import { request as httpRequest, type IncomingMessage, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest, type RequestOptions as HttpsRequestOptions } from "node:https";
import { posix } from "node:path";
import { XMLParser } from "fast-xml-parser";
import type { ExternalMount, FileSystemEntry, StorageConfig, StorageDetails, StorageUsage } from "@mfm/shared";
import { DriverError, classifyNodeError, toDriverError } from "./driver-error.js";
import type { ConnectionCheck, SearchOptions, StorageDriver } from "./storage-driver.js";

interface WebDavConfig {
  storageId: string;
  baseUrl: URL;
  username: string;
  password: string;
  rootPath: string;
  allowInsecureTls: boolean;
}

// A resource as reported by PROPFIND. `path` is relative to the configured base URL (decoded).
export interface DavResource {
  path: string;
  name: string;
  isCollection: boolean;
  sizeBytes: number | null;
  modifiedAt: string | null;
  quotaAvailableBytes?: number;
  quotaUsedBytes?: number;
}

interface DavResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

const REQUEST_TIMEOUT_MS = 30_000;

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:quota-available-bytes/><d:quota-used-bytes/></d:prop></d:propfind>`;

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

const joinPath = (base: string, leaf: string): string => {
  const normalized = normalizePath(base);
  return normalized === "/" ? `/${leaf}` : `${normalized}/${leaf}`;
};

const decodePathSegments = (path: string): string =>
  path
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");

const encodeRemotePath = (path: string): string =>
  normalizePath(path)
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

const toArray = <T>(value: T | T[] | undefined): T[] => {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
};

const httpStatusError = (status: number, context: string): DriverError => {
  if (status === 401) {
    return new DriverError("AUTH_FAILED", `${context}: authentication failed (HTTP 401). Check username and password.`);
  }
  if (status === 403) {
    return new DriverError("PERMISSION_DENIED", `${context}: permission denied (HTTP 403).`);
  }
  if (status === 404) {
    return new DriverError("PATH_NOT_FOUND", `${context}: path not found (HTTP 404).`);
  }
  if (status === 409) {
    return new DriverError("PATH_NOT_FOUND", `${context}: parent folder does not exist (HTTP 409).`);
  }
  return new DriverError("UNKNOWN", `${context}: unexpected HTTP ${status}.`);
};

// Namespace-agnostic: `removeNSPrefix` strips `d:`, `D:`, `ns0:` and similar prefixes.
const multistatusParser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => name === "response" || name === "propstat"
});

const hasCollectionMarker = (resourceType: unknown): boolean =>
  typeof resourceType === "object" && resourceType !== null && "collection" in resourceType;

const readNonNegativeNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
};

const parseHrefPath = (href: string): string => {
  const pathname = /^https?:\/\//i.test(href) ? new URL(href).pathname : href;
  return decodePathSegments(pathname);
};

// Parses a 207 Multi-Status body. Paths are returned relative to `baseUrl`.
export const parseMultistatus = (xml: string, baseUrl: URL): DavResource[] => {
  const parsed = multistatusParser.parse(xml) as { multistatus?: { response?: unknown } };
  if (!parsed.multistatus) {
    throw new DriverError("UNKNOWN", "WebDAV server returned a response that is not a multistatus document.");
  }

  const basePath = normalizePath(decodePathSegments(baseUrl.pathname));
  const resources: DavResource[] = [];

  for (const response of toArray<unknown>(parsed.multistatus.response)) {
    const item = response as { href?: unknown; propstat?: unknown };
    const href = String(item.href ?? "").trim();
    if (!href) continue;

    const decoded = normalizePath(parseHrefPath(href));
    let relative = decoded;
    if (basePath !== "/") {
      if (decoded === basePath) {
        relative = "/";
      } else if (decoded.startsWith(`${basePath}/`)) {
        relative = decoded.slice(basePath.length);
      }
    }
    relative = normalizePath(relative);

    const propstats = toArray<{ status?: unknown; prop?: unknown }>(item.propstat as { status?: unknown; prop?: unknown } | undefined);
    const okStats = propstats.filter((stat) => /\b200\b/.test(String(stat.status ?? "")));
    const sources = okStats.length > 0 ? okStats : propstats;
    const prop: Record<string, unknown> = Object.assign({}, ...sources.map((stat) => (stat.prop ?? {}) as object));

    const isCollection = hasCollectionMarker(prop.resourcetype);
    const size = readNonNegativeNumber(prop.getcontentlength);
    const lastModified = prop.getlastmodified ? Date.parse(String(prop.getlastmodified)) : Number.NaN;

    resources.push({
      path: relative,
      name: relative === "/" ? "" : relative.split("/").pop() ?? "",
      isCollection,
      sizeBytes: isCollection ? null : (size ?? 0),
      modifiedAt: Number.isNaN(lastModified) ? null : new Date(lastModified).toISOString(),
      quotaAvailableBytes: readNonNegativeNumber(prop["quota-available-bytes"]),
      quotaUsedBytes: readNonNegativeNumber(prop["quota-used-bytes"])
    });
  }

  return resources;
};

export class WebDavStorageDriver implements StorageDriver {
  provider = "webdav" as const;

  private getConfig(storage: StorageConfig): WebDavConfig {
    const rawUrl = String(storage.options?.baseUrl ?? "").trim();
    const username = String(storage.options?.username ?? "").trim();
    const password = String(storage.options?.password ?? "");

    if (!rawUrl || !username || !password) {
      throw new DriverError("INVALID_CONFIG", "WebDAV requires baseUrl, username and password");
    }

    let baseUrl: URL;
    try {
      baseUrl = new URL(rawUrl);
    } catch {
      throw new DriverError("INVALID_CONFIG", "WebDAV baseUrl must be a valid URL");
    }
    if (baseUrl.protocol !== "http:" && baseUrl.protocol !== "https:") {
      throw new DriverError("INVALID_CONFIG", "WebDAV baseUrl must use http or https");
    }

    const insecure = storage.options?.allowInsecureTls;
    return {
      storageId: storage.id,
      baseUrl,
      username,
      password,
      rootPath: normalizePath(String(storage.options?.rootPath ?? "/")),
      allowInsecureTls: insecure === true || insecure === "true"
    };
  }

  private toRemotePath(cfg: WebDavConfig, uiPath: string): string {
    const requested = normalizePath(uiPath);
    return cfg.rootPath === "/" ? requested : normalizePath(posix.join(cfg.rootPath, requested));
  }

  private buildUrl(cfg: WebDavConfig, remotePath: string): URL {
    const base = cfg.baseUrl.toString().replace(/\/+$/, "");
    return new URL(`${base}${encodeRemotePath(remotePath)}`);
  }

  private send(cfg: WebDavConfig, method: string, url: URL, options: { headers?: Record<string, string>; body?: Buffer | string } = {}): Promise<DavResponse> {
    const headers: Record<string, string> = {
      Authorization: `Basic ${Buffer.from(`${cfg.username}:${cfg.password}`).toString("base64")}`,
      ...options.headers
    };
    if (options.body !== undefined) {
      headers["Content-Length"] = String(Buffer.byteLength(options.body));
    }

    const requestOptions: HttpsRequestOptions = {
      method,
      headers,
      timeout: REQUEST_TIMEOUT_MS,
      rejectUnauthorized: !cfg.allowInsecureTls
    };

    return new Promise((resolve, reject) => {
      const onResponse = (res: IncomingMessage): void => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("error", (error) => reject(toDriverError(error)));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      };

      const req =
        url.protocol === "https:"
          ? httpsRequest(url, requestOptions, onResponse)
          : httpRequest(url, requestOptions, onResponse);

      req.on("timeout", () => {
        req.destroy(Object.assign(new Error(`no response within ${REQUEST_TIMEOUT_MS / 1000}s`), { code: "ETIMEDOUT" }));
      });
      req.on("error", (error) => reject(classifyNodeError(error) ?? toDriverError(error)));
      req.end(options.body);
    });
  }

  private async propfind(cfg: WebDavConfig, remotePath: string, depth: "0" | "1"): Promise<DavResource[]> {
    const response = await this.send(cfg, "PROPFIND", this.buildUrl(cfg, remotePath), {
      headers: { Depth: depth, "Content-Type": "application/xml; charset=utf-8" },
      body: PROPFIND_BODY
    });
    if (response.status !== 207) {
      throw httpStatusError(response.status, `PROPFIND ${remotePath}`);
    }
    return parseMultistatus(response.body.toString("utf8"), cfg.baseUrl);
  }

  private async ensureDirectory(cfg: WebDavConfig, remotePath: string): Promise<void> {
    const segments = normalizePath(remotePath).split("/").filter(Boolean);
    let current = "";
    for (const segment of segments) {
      current += `/${segment}`;
      const response = await this.send(cfg, "MKCOL", this.buildUrl(cfg, current));
      // 405 means the collection already exists.
      if (response.status !== 201 && response.status !== 405) {
        throw httpStatusError(response.status, `MKCOL ${current}`);
      }
    }
  }

  private async listRemote(cfg: WebDavConfig, uiPath: string): Promise<FileSystemEntry[]> {
    const normalizedUi = normalizePath(uiPath);
    const remote = this.toRemotePath(cfg, normalizedUi);
    const resources = await this.propfind(cfg, remote, "1");
    const requestedRemote = normalizePath(remote);

    return resources
      .filter((resource) => normalizePath(resource.path) !== requestedRemote)
      .map((resource) => ({
        storageId: cfg.storageId,
        path: joinPath(normalizedUi, resource.name),
        name: resource.name,
        type: resource.isCollection ? ("folder" as const) : ("file" as const),
        sizeBytes: resource.isCollection ? null : resource.sizeBytes,
        modifiedAt: resource.modifiedAt ?? undefined
      }));
  }

  async init(storage: StorageConfig): Promise<ConnectionCheck> {
    const entries = await this.list(storage, "/");
    return { entryCount: entries.length };
  }

  async getDetails(storage: StorageConfig): Promise<StorageDetails> {
    const cfg = this.getConfig(storage);
    const resources = await this.propfind(cfg, cfg.rootPath, "0");
    const root = resources.find((resource) => normalizePath(resource.path) === cfg.rootPath) ?? resources[0];
    const free = root?.quotaAvailableBytes;
    const used = root?.quotaUsedBytes;

    if (free === undefined || used === undefined) {
      return {
        usage: {
          available: false,
          reason: "Server did not report quota-available-bytes and quota-used-bytes for this folder"
        }
      };
    }

    const total = used + free;
    return {
      usage: {
        available: true,
        totalBytes: total,
        usedBytes: used,
        freeBytes: free,
        usedPercent: total > 0 ? (used / total) * 100 : 0
      }
    };
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    return this.listRemote(this.getConfig(storage), path);
  }

  async usage(storage: StorageConfig): Promise<StorageUsage> {
    const details = await this.getDetails(storage);
    if (!details.usage.available) {
      return usageUnavailable;
    }
    return {
      totalBytes: details.usage.totalBytes,
      usedBytes: details.usage.usedBytes,
      freeBytes: details.usage.freeBytes,
      usedPercent: details.usage.usedPercent
    };
  }

  async mounts(_storage: StorageConfig): Promise<ExternalMount[]> {
    return [];
  }

  async folderSize(storage: StorageConfig, path: string): Promise<number> {
    const walk = async (uiPath: string): Promise<number> => {
      let total = 0;
      for (const entry of await this.list(storage, uiPath)) {
        if (entry.type === "folder") {
          total += await walk(entry.path);
        } else {
          total += entry.sizeBytes ?? 0;
        }
      }
      return total;
    };

    return walk(path);
  }

  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    const needle = options.query.trim().toLowerCase();
    const limit = options.limit ?? 100;
    const type = options.type ?? "all";
    const results: FileSystemEntry[] = [];

    const walk = async (uiPath: string): Promise<void> => {
      for (const entry of await this.list(storage, uiPath)) {
        if (results.length >= limit) {
          return;
        }

        const isFolder = entry.type === "folder";
        const matchesType = type === "all" || (type === "folders" && isFolder) || (type === "files" && !isFolder);
        if (entry.name.toLowerCase().includes(needle) && matchesType) {
          results.push(entry);
        }

        if (isFolder) {
          await walk(entry.path);
        }
      }
    };

    await walk(normalizePath(options.path ?? "/"));
    return results.slice(0, limit);
  }

  async mkdir(storage: StorageConfig, path: string): Promise<void> {
    const cfg = this.getConfig(storage);
    await this.ensureDirectory(cfg, this.toRemotePath(cfg, path));
  }

  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const cfg = this.getConfig(storage);
    const source = this.toRemotePath(cfg, sourcePath);
    const [sourceResource] = await this.propfind(cfg, source, "0");
    if (!sourceResource) {
      throw new DriverError("PATH_NOT_FOUND", `WebDAV source not found: ${sourcePath}`);
    }

    if (sourceResource.isCollection) {
      await this.ensureDirectory(cfg, this.toRemotePath(cfg, destinationPath));
      for (const child of await this.list(storage, sourcePath)) {
        await this.copy(storage, child.path, joinPath(destinationPath, child.name));
      }
      return;
    }

    const content = await this.download(storage, sourcePath);
    await this.upload(storage, posix.dirname(normalizePath(destinationPath)), [
      { filename: posix.basename(normalizePath(destinationPath)), data: content }
    ]);
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const cfg = this.getConfig(storage);
    const destination = this.buildUrl(cfg, this.toRemotePath(cfg, destinationPath));
    const response = await this.send(cfg, "MOVE", this.buildUrl(cfg, this.toRemotePath(cfg, sourcePath)), {
      headers: { Destination: destination.toString(), Overwrite: "T" }
    });
    if (response.status !== 201 && response.status !== 204) {
      throw httpStatusError(response.status, `MOVE ${sourcePath}`);
    }
  }

  async remove(storage: StorageConfig, path: string): Promise<void> {
    const cfg = this.getConfig(storage);
    const response = await this.send(cfg, "DELETE", this.buildUrl(cfg, this.toRemotePath(cfg, path)));
    if (response.status !== 200 && response.status !== 204) {
      throw httpStatusError(response.status, `DELETE ${path}`);
    }
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    const cfg = this.getConfig(storage);
    const remoteDir = this.toRemotePath(cfg, path);
    await this.ensureDirectory(cfg, remoteDir);
    for (const file of files) {
      const target = this.buildUrl(cfg, joinPath(remoteDir, file.filename));
      const response = await this.send(cfg, "PUT", target, {
        headers: { "Content-Type": "application/octet-stream" },
        body: file.data
      });
      if (response.status !== 200 && response.status !== 201 && response.status !== 204) {
        throw httpStatusError(response.status, `PUT ${file.filename}`);
      }
    }
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    const cfg = this.getConfig(storage);
    const response = await this.send(cfg, "GET", this.buildUrl(cfg, this.toRemotePath(cfg, path)));
    if (response.status < 200 || response.status > 299) {
      throw httpStatusError(response.status, `GET ${path}`);
    }
    return response.body;
  }
}
