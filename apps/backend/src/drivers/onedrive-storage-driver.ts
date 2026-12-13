import { basename, posix } from "node:path";
import type { ExternalMount, FileSystemEntry, StorageConfig, StorageUsage } from "@mfm/shared";
import type { SearchOptions, StorageDriver } from "./storage-driver.js";

interface OneDriveOptions {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  driveId: string;
  rootPath: string;
}

interface TokenCacheEntry {
  token: string;
  expiresAt: number;
}

interface OneDriveItem {
  id: string;
  name: string;
  size?: number;
  lastModifiedDateTime?: string;
  folder?: { childCount?: number };
  parentReference?: {
    id?: string;
    path?: string;
  };
}

const usageUnavailable: StorageUsage = {
  totalBytes: null,
  usedBytes: null,
  freeBytes: null,
  usedPercent: null
};

const normalizePath = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) return "/";
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const normalized = withSlash.replace(/\/+$/, "");
  return normalized || "/";
};

const splitPath = (value: string): string[] => normalizePath(value).split("/").filter(Boolean);

const combinePath = (basePath: string, name: string): string => {
  const base = normalizePath(basePath);
  return base === "/" ? `/${name}` : `${base}/${name}`;
};

const sleep = async (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export class OneDriveStorageDriver implements StorageDriver {
  provider = "onedrive" as const;
  private readonly tokenCache = new Map<string, TokenCacheEntry>();

  private getOptions(storage: StorageConfig): OneDriveOptions {
    const tenantId = String(storage.options?.tenantId ?? "").trim();
    const clientId = String(storage.options?.clientId ?? "").trim();
    const clientSecret = String(storage.options?.clientSecret ?? "").trim();
    const refreshToken = String(storage.options?.refreshToken ?? "").trim();
    const driveId = String(storage.options?.driveId ?? "me").trim() || "me";
    const rootPath = normalizePath(String(storage.options?.rootPath ?? "/"));

    if (!tenantId || !clientId || !clientSecret || !refreshToken) {
      throw new Error("OneDrive credentials are incomplete");
    }

    return { tenantId, clientId, clientSecret, refreshToken, driveId, rootPath };
  }

  private async getAccessToken(storage: StorageConfig): Promise<string> {
    const cached = this.tokenCache.get(storage.id);
    if (cached && cached.expiresAt > Date.now() + 5000) {
      return cached.token;
    }

    const options = this.getOptions(storage);
    const form = new URLSearchParams({
      client_id: options.clientId,
      client_secret: options.clientSecret,
      refresh_token: options.refreshToken,
      grant_type: "refresh_token",
      scope: "offline_access Files.ReadWrite.All"
    });

    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(options.tenantId)}/oauth2/v2.0/token`;
    const response = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form
    });

    if (!response.ok) {
      throw new Error(`OneDrive auth failed (${response.status})`);
    }

    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) {
      throw new Error("OneDrive did not return access token");
    }

    const expiresInSec = typeof body.expires_in === "number" ? body.expires_in : 3600;
    this.tokenCache.set(storage.id, {
      token: body.access_token,
      expiresAt: Date.now() + expiresInSec * 1000
    });

    return body.access_token;
  }

  private getDriveBasePath(storage: StorageConfig): string {
    const options = this.getOptions(storage);
    return options.driveId.toLowerCase() === "me"
      ? "/me/drive"
      : `/drives/${encodeURIComponent(options.driveId)}`;
  }

  private encodeDrivePath(path: string): string {
    const segments = splitPath(path);
    if (segments.length === 0) {
      return "";
    }
    return segments.map((segment) => encodeURIComponent(segment)).join("/");
  }

  private toScopedPath(storage: StorageConfig, path: string): string {
    const options = this.getOptions(storage);
    const requestPath = normalizePath(path);
    return options.rootPath === "/" ? requestPath : normalizePath(posix.join(options.rootPath, requestPath));
  }

  private toUserPath(storage: StorageConfig, scopedPath: string): string {
    const options = this.getOptions(storage);
    const normalizedScoped = normalizePath(scopedPath);

    if (options.rootPath === "/") {
      return normalizedScoped;
    }

    if (normalizedScoped === options.rootPath) {
      return "/";
    }

    if (normalizedScoped.startsWith(`${options.rootPath}/`)) {
      return normalizePath(normalizedScoped.slice(options.rootPath.length));
    }

    return normalizedScoped;
  }

  private async graphRequest<T>(
    storage: StorageConfig,
    method: string,
    path: string,
    init?: { query?: Record<string, string>; body?: unknown }
  ): Promise<T> {
    const token = await this.getAccessToken(storage);
    const url = new URL(`https://graph.microsoft.com/v1.0${path}`);
    if (init?.query) {
      for (const [key, value] of Object.entries(init.query)) {
        url.searchParams.set(key, value);
      }
    }

    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.body === undefined ? {} : { "Content-Type": "application/json" })
      },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body)
    });

    if (!response.ok) {
      const message = await response.text();
      throw new Error(`OneDrive API ${response.status}: ${message}`);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  private async graphRequestRaw(
    storage: StorageConfig,
    method: string,
    path: string,
    body?: BodyInit | null,
    contentType?: string
  ): Promise<Response> {
    const token = await this.getAccessToken(storage);
    const url = new URL(`https://graph.microsoft.com/v1.0${path}`);
    return fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(contentType ? { "Content-Type": contentType } : {})
      },
      body
    });
  }

  private toEntry(storage: StorageConfig, basePath: string, item: OneDriveItem): FileSystemEntry {
    const scopedPath = combinePath(basePath, item.name);
    const userPath = this.toUserPath(storage, scopedPath);

    return {
      storageId: storage.id,
      path: userPath,
      name: item.name,
      type: item.folder ? "folder" : "file",
      sizeBytes: item.folder ? null : Number(item.size ?? 0),
      modifiedAt: item.lastModifiedDateTime
    };
  }

  private async getItemByScopedPath(storage: StorageConfig, scopedPath: string): Promise<OneDriveItem | null> {
    const base = this.getDriveBasePath(storage);
    const normalized = normalizePath(scopedPath);

    if (normalized === "/") {
      return this.graphRequest<OneDriveItem>(storage, "GET", `${base}/root`);
    }

    const encoded = this.encodeDrivePath(normalized);
    return this.graphRequest<OneDriveItem>(storage, "GET", `${base}/root:/${encoded}`);
  }

  private async listChildrenByScopedPath(storage: StorageConfig, scopedPath: string): Promise<OneDriveItem[]> {
    const base = this.getDriveBasePath(storage);
    const normalized = normalizePath(scopedPath);
    const path =
      normalized === "/"
        ? `${base}/root/children`
        : `${base}/root:/${this.encodeDrivePath(normalized)}:/children`;

    const result = await this.graphRequest<{ value: OneDriveItem[] }>(storage, "GET", path, {
      query: {
        "$top": "999",
        "$select": "id,name,size,lastModifiedDateTime,folder,parentReference"
      }
    });

    return result.value ?? [];
  }

  private async ensureFolderScopedPath(storage: StorageConfig, scopedPath: string): Promise<void> {
    const base = this.getDriveBasePath(storage);
    const normalized = normalizePath(scopedPath);
    if (normalized === "/") {
      return;
    }

    let currentPath = "";
    for (const segment of splitPath(normalized)) {
      currentPath = currentPath ? `${currentPath}/${segment}` : `/${segment}`;
      try {
        const existing = await this.getItemByScopedPath(storage, currentPath);
        if (existing?.folder) {
          continue;
        }
      } catch {
        // Create missing segment below.
      }

      const parentPath = normalizePath(posix.dirname(currentPath));
      const createEndpoint =
        parentPath === "/"
          ? `${base}/root/children`
          : `${base}/root:/${this.encodeDrivePath(parentPath)}:/children`;

      await this.graphRequest(storage, "POST", createEndpoint, {
        body: {
          name: segment,
          folder: {},
          "@microsoft.graph.conflictBehavior": "replace"
        }
      });
    }
  }

  private async waitCopyCompletion(storage: StorageConfig, monitorUrl: string): Promise<void> {
    const token = await this.getAccessToken(storage);

    for (let attempt = 0; attempt < 60; attempt += 1) {
      const response = await fetch(monitorUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      if (response.status === 202) {
        await sleep(1000);
        continue;
      }

      if (!response.ok) {
        const message = await response.text();
        throw new Error(`OneDrive copy failed: ${response.status} ${message}`);
      }

      return;
    }

    throw new Error("OneDrive copy timed out");
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    const scopedPath = this.toScopedPath(storage, path);
    const children = await this.listChildrenByScopedPath(storage, scopedPath);
    return children.map((item) => this.toEntry(storage, scopedPath, item));
  }

  async usage(storage: StorageConfig): Promise<StorageUsage> {
    const base = this.getDriveBasePath(storage);
    const drive = await this.graphRequest<{ quota?: { total?: number; used?: number; remaining?: number } }>(
      storage,
      "GET",
      base,
      { query: { "$select": "quota" } }
    );

    const total = Number(drive.quota?.total ?? 0);
    const used = Number(drive.quota?.used ?? 0);
    const remaining = Number(drive.quota?.remaining ?? Math.max(total - used, 0));

    if (!total || Number.isNaN(total)) {
      return usageUnavailable;
    }

    return {
      totalBytes: total,
      usedBytes: used,
      freeBytes: remaining,
      usedPercent: total > 0 ? (used / total) * 100 : null
    };
  }

  async mounts(_storage: StorageConfig): Promise<ExternalMount[]> {
    return [];
  }

  async folderSize(storage: StorageConfig, path: string): Promise<number> {
    const startScopedPath = this.toScopedPath(storage, path);

    const walk = async (scopedPath: string): Promise<number> => {
      const children = await this.listChildrenByScopedPath(storage, scopedPath);
      let total = 0;

      for (const child of children) {
        if (child.folder) {
          const childPath = combinePath(scopedPath, child.name);
          total += await walk(childPath);
        } else {
          total += Number(child.size ?? 0);
        }
      }

      return total;
    };

    return walk(startScopedPath);
  }

  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    const startPath = normalizePath(options.path ?? "/");
    const startScopedPath = this.toScopedPath(storage, startPath);
    const needle = options.query.trim().toLowerCase();
    const type = options.type ?? "all";
    const limit = options.limit ?? 100;
    const results: FileSystemEntry[] = [];

    const walk = async (scopedPath: string): Promise<void> => {
      if (results.length >= limit) {
        return;
      }

      const children = await this.listChildrenByScopedPath(storage, scopedPath);
      for (const child of children) {
        if (results.length >= limit) {
          return;
        }

        const entry = this.toEntry(storage, scopedPath, child);
        const isFolder = entry.type === "folder";
        const matchesType = type === "all" || (type === "folders" && isFolder) || (type === "files" && !isFolder);

        if (entry.name.toLowerCase().includes(needle) && matchesType) {
          results.push(entry);
        }

        if (isFolder) {
          await walk(this.toScopedPath(storage, entry.path));
        }
      }
    };

    await walk(startScopedPath);
    return results;
  }

  async mkdir(storage: StorageConfig, path: string): Promise<void> {
    const scopedPath = this.toScopedPath(storage, path);
    await this.ensureFolderScopedPath(storage, scopedPath);
  }

  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const base = this.getDriveBasePath(storage);
    const sourceScopedPath = this.toScopedPath(storage, sourcePath);
    const destinationScopedPath = this.toScopedPath(storage, destinationPath);

    const source = await this.getItemByScopedPath(storage, sourceScopedPath);
    if (!source) {
      throw new Error("OneDrive source path not found");
    }

    const destinationParentScopedPath = normalizePath(posix.dirname(destinationScopedPath));
    await this.ensureFolderScopedPath(storage, destinationParentScopedPath);
    const destinationParent = await this.getItemByScopedPath(storage, destinationParentScopedPath);
    if (!destinationParent?.id) {
      throw new Error("OneDrive destination parent not found");
    }

    const destinationName = basename(destinationScopedPath);

    const response = await this.graphRequestRaw(
      storage,
      "POST",
      `${base}/items/${encodeURIComponent(source.id)}/copy`,
      JSON.stringify({
        parentReference: {
          id: destinationParent.id
        },
        name: destinationName
      }),
      "application/json"
    );

    if (response.status === 202) {
      const monitorUrl = response.headers.get("location");
      if (!monitorUrl) {
        throw new Error("OneDrive copy did not return monitor URL");
      }
      await this.waitCopyCompletion(storage, monitorUrl);
      return;
    }

    if (!response.ok) {
      const message = await response.text();
      throw new Error(`OneDrive copy failed: ${response.status} ${message}`);
    }
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const base = this.getDriveBasePath(storage);
    const sourceScopedPath = this.toScopedPath(storage, sourcePath);
    const destinationScopedPath = this.toScopedPath(storage, destinationPath);

    const source = await this.getItemByScopedPath(storage, sourceScopedPath);
    if (!source?.id) {
      throw new Error("OneDrive source path not found");
    }

    const destinationParentScopedPath = normalizePath(posix.dirname(destinationScopedPath));
    await this.ensureFolderScopedPath(storage, destinationParentScopedPath);
    const destinationParent = await this.getItemByScopedPath(storage, destinationParentScopedPath);
    if (!destinationParent?.id) {
      throw new Error("OneDrive destination parent not found");
    }

    const destinationName = basename(destinationScopedPath);

    await this.graphRequest(storage, "PATCH", `${base}/items/${encodeURIComponent(source.id)}`, {
      body: {
        parentReference: {
          id: destinationParent.id
        },
        name: destinationName
      }
    });
  }

  async remove(storage: StorageConfig, path: string): Promise<void> {
    const base = this.getDriveBasePath(storage);
    const scopedPath = this.toScopedPath(storage, path);
    const target = await this.getItemByScopedPath(storage, scopedPath);
    if (!target?.id) {
      return;
    }

    await this.graphRequest(storage, "DELETE", `${base}/items/${encodeURIComponent(target.id)}`);
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    const base = this.getDriveBasePath(storage);
    const destinationScopedPath = this.toScopedPath(storage, path);
    await this.ensureFolderScopedPath(storage, destinationScopedPath);

    for (const file of files) {
      const filePath = normalizePath(posix.join(destinationScopedPath, file.filename));
      const encodedPath = this.encodeDrivePath(filePath);
        const response = await this.graphRequestRaw(
          storage,
          "PUT",
          `${base}/root:/${encodedPath}:/content`,
          new Uint8Array(file.data),
          "application/octet-stream"
        );

      if (!response.ok) {
        const message = await response.text();
        throw new Error(`OneDrive upload failed: ${response.status} ${message}`);
      }
    }
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    const base = this.getDriveBasePath(storage);
    const scopedPath = this.toScopedPath(storage, path);
    const encodedPath = this.encodeDrivePath(scopedPath);
    const response = await this.graphRequestRaw(storage, "GET", `${base}/root:/${encodedPath}:/content`);
    if (!response.ok) {
      const message = await response.text();
      throw new Error(`OneDrive download failed: ${response.status} ${message}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }
}
