import { basename, posix } from "node:path";
import type { ExternalMount, FileSystemEntry, StorageConfig, StorageUsage } from "@mfm/shared";
import type { SearchOptions, StorageDriver } from "./storage-driver.js";

interface GoogleDriveOptions {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  rootFolderId: string;
}

interface GoogleDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  parents?: string[];
}

interface TokenCacheEntry {
  token: string;
  expiresAt: number;
}

const usageUnavailable: StorageUsage = {
  totalBytes: null,
  usedBytes: null,
  freeBytes: null,
  usedPercent: null
};

const FOLDER_MIME = "application/vnd.google-apps.folder";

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

const escapeQueryValue = (value: string): string => value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export class GDriveStorageDriver implements StorageDriver {
  provider = "gdrive" as const;
  private readonly tokenCache = new Map<string, TokenCacheEntry>();

  private getOptions(storage: StorageConfig): GoogleDriveOptions {
    const clientId = String(storage.options?.clientId ?? "").trim();
    const clientSecret = String(storage.options?.clientSecret ?? "").trim();
    const refreshToken = String(storage.options?.refreshToken ?? "").trim();
    const rootFolderId = String(storage.options?.rootFolderId ?? "root").trim() || "root";

    if (!clientId || !clientSecret || !refreshToken) {
      throw new Error("Google Drive credentials are incomplete");
    }

    return { clientId, clientSecret, refreshToken, rootFolderId };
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
      grant_type: "refresh_token"
    });

    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form
    });

    if (!response.ok) {
      throw new Error(`Google Drive auth failed (${response.status})`);
    }

    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) {
      throw new Error("Google Drive did not return access token");
    }

    const expiresInSec = typeof body.expires_in === "number" ? body.expires_in : 3600;
    this.tokenCache.set(storage.id, {
      token: body.access_token,
      expiresAt: Date.now() + expiresInSec * 1000
    });

    return body.access_token;
  }

  private async driveRequest<T>(
    storage: StorageConfig,
    method: string,
    path: string,
    init?: { query?: Record<string, string>; body?: unknown }
  ): Promise<T> {
    const token = await this.getAccessToken(storage);
    const url = new URL(`https://www.googleapis.com/drive/v3${path}`);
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
      throw new Error(`Google Drive API ${response.status}: ${message}`);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  private async driveRequestRaw(
    storage: StorageConfig,
    method: string,
    path: string,
    init?: { query?: Record<string, string>; body?: BodyInit | null; contentType?: string }
  ): Promise<Response> {
    const token = await this.getAccessToken(storage);
    const url = new URL(`https://www.googleapis.com/drive/v3${path}`);
    if (init?.query) {
      for (const [key, value] of Object.entries(init.query)) {
        url.searchParams.set(key, value);
      }
    }

    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.contentType ? { "Content-Type": init.contentType } : {})
      },
      body: init?.body
    });

    if (!response.ok) {
      const message = await response.text();
      throw new Error(`Google Drive API ${response.status}: ${message}`);
    }

    return response;
  }

  private toScopedPath(storage: StorageConfig, path: string): string {
    const configuredRoot = normalizePath(String(storage.options?.rootPath ?? "/"));
    const requestPath = normalizePath(path);
    const scoped = configuredRoot === "/" ? requestPath : normalizePath(posix.join(configuredRoot, requestPath));
    return scoped;
  }

  private async findChildByName(storage: StorageConfig, parentId: string, name: string): Promise<GoogleDriveFile | null> {
    const q = `'${escapeQueryValue(parentId)}' in parents and trashed = false and name = '${escapeQueryValue(name)}'`;
    const data = await this.driveRequest<{ files: GoogleDriveFile[] }>(storage, "GET", "/files", {
      query: {
        q,
        pageSize: "50",
        fields: "files(id,name,mimeType,size,modifiedTime,parents)"
      }
    });
    return data.files[0] ?? null;
  }

  private async resolveFolderId(storage: StorageConfig, path: string, createMissing = false): Promise<string | null> {
    const options = this.getOptions(storage);
    const scopedPath = this.toScopedPath(storage, path);
    const segments = splitPath(scopedPath);

    let parentId = options.rootFolderId;
    for (const segment of segments) {
      const child = await this.findChildByName(storage, parentId, segment);
      if (!child) {
        if (!createMissing) {
          return null;
        }
        const created = await this.driveRequest<GoogleDriveFile>(storage, "POST", "/files", {
          body: {
            name: segment,
            mimeType: FOLDER_MIME,
            parents: [parentId]
          }
        });
        parentId = created.id;
        continue;
      }

      if (child.mimeType !== FOLDER_MIME) {
        return null;
      }
      parentId = child.id;
    }

    return parentId;
  }

  private async resolveEntry(storage: StorageConfig, path: string): Promise<GoogleDriveFile | null> {
    const scopedPath = this.toScopedPath(storage, path);
    if (scopedPath === "/") {
      return {
        id: this.getOptions(storage).rootFolderId,
        name: "root",
        mimeType: FOLDER_MIME
      };
    }

    const segments = splitPath(scopedPath);
    const name = segments.pop();
    if (!name) {
      return null;
    }
    const parentPath = segments.length > 0 ? `/${segments.join("/")}` : "/";
    const parentId = await this.resolveFolderId(storage, parentPath, false);
    if (!parentId) {
      return null;
    }
    return this.findChildByName(storage, parentId, name);
  }

  private toEntry(storage: StorageConfig, basePath: string, file: GoogleDriveFile): FileSystemEntry {
    return {
      storageId: storage.id,
      path: combinePath(basePath, file.name),
      name: file.name,
      type: file.mimeType === FOLDER_MIME ? "folder" : "file",
      sizeBytes: file.mimeType === FOLDER_MIME ? null : Number(file.size ?? 0),
      modifiedAt: file.modifiedTime
    };
  }

  private async listChildren(storage: StorageConfig, folderId: string): Promise<GoogleDriveFile[]> {
    const q = `'${escapeQueryValue(folderId)}' in parents and trashed = false`;
    const data = await this.driveRequest<{ files: GoogleDriveFile[] }>(storage, "GET", "/files", {
      query: {
        q,
        pageSize: "1000",
        fields: "files(id,name,mimeType,size,modifiedTime,parents)",
        orderBy: "folder,name"
      }
    });
    return data.files;
  }

  private async copyFolderRecursive(
    storage: StorageConfig,
    sourceFolderId: string,
    destinationParentId: string,
    destinationName: string
  ): Promise<void> {
    const createdFolder = await this.driveRequest<GoogleDriveFile>(storage, "POST", "/files", {
      body: {
        name: destinationName,
        mimeType: FOLDER_MIME,
        parents: [destinationParentId]
      }
    });

    const children = await this.listChildren(storage, sourceFolderId);
    for (const child of children) {
      if (child.mimeType === FOLDER_MIME) {
        await this.copyFolderRecursive(storage, child.id, createdFolder.id, child.name);
      } else {
        await this.driveRequest<GoogleDriveFile>(storage, "POST", `/files/${encodeURIComponent(child.id)}/copy`, {
          body: {
            name: child.name,
            parents: [createdFolder.id]
          }
        });
      }
    }
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    const scopedPath = this.toScopedPath(storage, path);
    const folderId = await this.resolveFolderId(storage, scopedPath, false);
    if (!folderId) {
      throw new Error(`Google Drive path not found: ${path}`);
    }

    const files = await this.listChildren(storage, folderId);
    const basePath = normalizePath(path);
    return files.map((file) => this.toEntry(storage, basePath, file));
  }

  async usage(storage: StorageConfig): Promise<StorageUsage> {
    const about = await this.driveRequest<{
      storageQuota?: { limit?: string; usage?: string; usageInDriveTrash?: string };
    }>(storage, "GET", "/about", {
      query: { fields: "storageQuota" }
    });

    const limit = Number(about.storageQuota?.limit ?? 0);
    const usage = Number(about.storageQuota?.usage ?? 0);
    if (!limit || Number.isNaN(limit)) {
      return usageUnavailable;
    }

    const free = Math.max(limit - usage, 0);
    return {
      totalBytes: limit,
      usedBytes: usage,
      freeBytes: free,
      usedPercent: limit > 0 ? (usage / limit) * 100 : null
    };
  }

  async mounts(_storage: StorageConfig): Promise<ExternalMount[]> {
    return [];
  }

  async folderSize(storage: StorageConfig, path: string): Promise<number> {
    const folderId = await this.resolveFolderId(storage, path, false);
    if (!folderId) {
      return 0;
    }

    const walk = async (id: string): Promise<number> => {
      const children = await this.listChildren(storage, id);
      let total = 0;
      for (const child of children) {
        if (child.mimeType === FOLDER_MIME) {
          total += await walk(child.id);
        } else {
          total += Number(child.size ?? 0);
        }
      }
      return total;
    };

    return walk(folderId);
  }

  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    const startPath = normalizePath(options.path ?? "/");
    const startFolderId = await this.resolveFolderId(storage, startPath, false);
    if (!startFolderId) {
      return [];
    }

    const needle = options.query.trim().toLowerCase();
    const type = options.type ?? "all";
    const limit = options.limit ?? 100;
    const results: FileSystemEntry[] = [];

    const walk = async (folderId: string, folderPath: string): Promise<void> => {
      if (results.length >= limit) {
        return;
      }
      const children = await this.listChildren(storage, folderId);
      for (const child of children) {
        if (results.length >= limit) {
          return;
        }
        const entry = this.toEntry(storage, folderPath, child);
        const isFolder = entry.type === "folder";
        const matchesType = type === "all" || (type === "folders" && isFolder) || (type === "files" && !isFolder);

        if (entry.name.toLowerCase().includes(needle) && matchesType) {
          results.push(entry);
        }

        if (isFolder) {
          await walk(child.id, entry.path);
        }
      }
    };

    await walk(startFolderId, startPath);
    return results;
  }

  async mkdir(storage: StorageConfig, path: string): Promise<void> {
    const scopedPath = this.toScopedPath(storage, path);
    const segments = splitPath(scopedPath);
    if (segments.length === 0) {
      return;
    }

    const folderName = segments.pop()!;
    const parentPath = segments.length > 0 ? `/${segments.join("/")}` : "/";
    const parentId = await this.resolveFolderId(storage, parentPath, true);
    if (!parentId) {
      throw new Error("Unable to resolve Google Drive parent folder");
    }

    const existing = await this.findChildByName(storage, parentId, folderName);
    if (existing?.mimeType === FOLDER_MIME) {
      return;
    }

    await this.driveRequest(storage, "POST", "/files", {
      body: {
        name: folderName,
        mimeType: FOLDER_MIME,
        parents: [parentId]
      }
    });
  }

  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const source = await this.resolveEntry(storage, sourcePath);
    if (!source) {
      throw new Error("Google Drive source path not found");
    }

    const destinationParentPath = normalizePath(posix.dirname(normalizePath(destinationPath)));
    const destinationName = basename(normalizePath(destinationPath));
    const destinationParentId = await this.resolveFolderId(storage, destinationParentPath, true);
    if (!destinationParentId) {
      throw new Error("Google Drive destination parent not found");
    }

    if (source.mimeType === FOLDER_MIME) {
      await this.copyFolderRecursive(storage, source.id, destinationParentId, destinationName);
      return;
    }

    await this.driveRequest(storage, "POST", `/files/${encodeURIComponent(source.id)}/copy`, {
      body: {
        name: destinationName,
        parents: [destinationParentId]
      }
    });
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const source = await this.resolveEntry(storage, sourcePath);
    if (!source) {
      throw new Error("Google Drive source path not found");
    }

    const destinationParentPath = normalizePath(posix.dirname(normalizePath(destinationPath)));
    const destinationName = basename(normalizePath(destinationPath));
    const destinationParentId = await this.resolveFolderId(storage, destinationParentPath, true);
    if (!destinationParentId) {
      throw new Error("Google Drive destination parent not found");
    }

    await this.driveRequest(storage, "PATCH", `/files/${encodeURIComponent(source.id)}`, {
      query: {
        addParents: destinationParentId,
        removeParents: (source.parents ?? []).join(","),
        fields: "id,name"
      },
      body: {
        name: destinationName
      }
    });
  }

  async remove(storage: StorageConfig, path: string): Promise<void> {
    const entry = await this.resolveEntry(storage, path);
    if (!entry) {
      return;
    }
    await this.driveRequest(storage, "DELETE", `/files/${encodeURIComponent(entry.id)}`);
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    const folderId = await this.resolveFolderId(storage, path, true);
    if (!folderId) {
      throw new Error("Google Drive destination folder not found");
    }

    for (const file of files) {
      const boundary = `mfm-${Math.random().toString(16).slice(2)}`;
      const metadata = JSON.stringify({
        name: file.filename,
        parents: [folderId]
      });
      const head = Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`);
      const mediaHeader = Buffer.from(`--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`);
      const tail = Buffer.from(`\r\n--${boundary}--`);
      const body = Buffer.concat([head, mediaHeader, file.data, tail]);

      await this.driveRequestRaw(storage, "POST", "/files", {
        query: { uploadType: "multipart" },
        body,
        contentType: `multipart/related; boundary=${boundary}`
      });
    }
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    const entry = await this.resolveEntry(storage, path);
    if (!entry || entry.mimeType === FOLDER_MIME) {
      throw new Error("Google Drive file not found or path is a folder");
    }

    const response = await this.driveRequestRaw(storage, "GET", `/files/${encodeURIComponent(entry.id)}`, {
      query: { alt: "media" }
    });

    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }
}
