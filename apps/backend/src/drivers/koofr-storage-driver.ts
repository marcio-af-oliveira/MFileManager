import { request as httpRequest, type ClientRequest, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect as tlsConnect } from "node:tls";
import type { Socket } from "node:net";
import { posix } from "node:path";
import type { DriverFieldOption, ExternalMount, FileSystemEntry, StorageConfig, StorageDetails, StorageUsage } from "@mfm/shared";
import { DriverError, classifyNodeError } from "./driver-error.js";
import type { ConnectionCheck, SearchOptions, StorageDriver } from "./storage-driver.js";

// Koofr API paths follow the published REST spec (https://app.koofr.net/api/v2/swagger-apppassword.json)
// and rclone's koofr backend. Content transfers live under /content.
export const DEFAULT_KOOFR_BASE_URL = "https://app.koofr.net";
const API_VERSION_HEADER = "2.1";
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRY_AFTER_MS = 30_000;
const MIB = 1024 * 1024;

interface KoofrConfig {
  storageId: string;
  baseUrl: URL;
  email: string;
  applicationPassword: string;
  mountId: string | null;
  rootFolder: string;
}

// Mount as returned by /api/v2.1/places and /api/v2.1/mounts/{id}. Quota values are in MiB.
export interface KoofrMount {
  id: string;
  name: string;
  isPrimary: boolean;
  spaceTotal?: number | null;
  spaceUsed?: number | null;
}

interface KoofrFile {
  name: string;
  type: "file" | "dir";
  size?: number;
  modified?: number;
}

interface KoofrResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

const usageUnavailable: StorageUsage = {
  totalBytes: null,
  usedBytes: null,
  freeBytes: null,
  usedPercent: null
};

const normalizePath = (value: string): string => {
  const normalized = posix.normalize(`/${value.trim()}`).replace(/\/+$/, "");
  return normalized || "/";
};

const joinUiPath = (base: string, leaf: string): string => normalizePath(posix.join(base, leaf));

const text = (value: unknown): string => String(value ?? "").trim();

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const retryAfterMs = (headers: IncomingHttpHeaders): number => {
  const raw = headers["retry-after"];
  const seconds = Number(Array.isArray(raw) ? raw[0] : raw);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return 1_000;
  }
  return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
};

const parseApiMessage = (body: Buffer): { code: string; message: string } => {
  try {
    const parsed = JSON.parse(body.toString("utf8")) as { error?: { code?: unknown; message?: unknown } };
    return { code: text(parsed.error?.code), message: text(parsed.error?.message) };
  } catch {
    return { code: "", message: "" };
  }
};

const parseJson = <T>(body: Buffer, context: string): T => {
  try {
    return JSON.parse(body.toString("utf8")) as T;
  } catch {
    throw new DriverError("UNKNOWN", `${context}: Koofr returned a response that is not JSON.`);
  }
};

// Honors NO_PROXY (exact host, domain suffix, or "*") and returns the proxy for the target, if any.
const proxyFor = (target: URL): URL | null => {
  const noProxy = (process.env.NO_PROXY ?? process.env.no_proxy ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase().replace(/^\./, ""))
    .filter(Boolean);
  const host = target.hostname.toLowerCase();
  if (noProxy.some((entry) => entry === "*" || host === entry || host.endsWith(`.${entry}`))) {
    return null;
  }

  const raw =
    target.protocol === "https:"
      ? (process.env.HTTPS_PROXY ?? process.env.https_proxy)
      : (process.env.HTTP_PROXY ?? process.env.http_proxy);
  if (!raw) {
    return null;
  }
  try {
    return new URL(raw);
  } catch {
    throw new DriverError("INVALID_CONFIG", "HTTPS_PROXY or HTTP_PROXY is not a valid URL");
  }
};

const proxyAuthorization = (proxy: URL): Record<string, string> => {
  if (!proxy.username) {
    return {};
  }
  const credentials = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
  return { "Proxy-Authorization": `Basic ${Buffer.from(credentials).toString("base64")}` };
};

const openTunnel = (proxy: URL, target: URL): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const authority = `${target.hostname}:${target.port || "443"}`;
    const req = httpRequest({
      host: proxy.hostname,
      port: Number(proxy.port || 80),
      method: "CONNECT",
      path: authority,
      headers: { Host: authority, ...proxyAuthorization(proxy) },
      agent: false
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error("proxy timed out")));
    req.once("connect", (response, socket) => {
      if (response.statusCode === 200) {
        socket.setTimeout(0);
        resolve(socket);
        return;
      }
      socket.destroy();
      reject(new DriverError("UNREACHABLE", `Proxy ${proxy.host} refused the connection to ${target.host} (HTTP ${response.statusCode})`));
    });
    req.once("error", (error) => {
      const code = (error as { code?: unknown }).code;
      reject(new DriverError("UNREACHABLE", `Could not reach proxy ${proxy.host}${typeof code === "string" ? ` (${code})` : ""}`));
    });
    req.end();
  });

const collect = (response: IncomingMessage): Promise<KoofrResponse> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    response.on("data", (chunk: Buffer) => chunks.push(chunk));
    response.on("error", reject);
    response.on("end", () =>
      resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) })
    );
  });

const exchange = (req: ClientRequest, body?: Buffer): Promise<KoofrResponse> =>
  new Promise((resolve, reject) => {
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.destroy(Object.assign(new Error(`no response within ${REQUEST_TIMEOUT_MS / 1000}s`), { code: "ETIMEDOUT" }));
    });
    req.once("response", (response) => {
      collect(response).then(resolve, reject);
    });
    req.once("error", reject);
    req.end(body);
  });

export class KoofrStorageDriver implements StorageDriver {
  provider = "koofr" as const;
  private readonly primaryMountIds = new Map<string, string>();

  private getConfig(storage: StorageConfig): KoofrConfig {
    const email = text(storage.options?.email);
    const applicationPassword = text(storage.options?.applicationPassword);
    if (!email || !applicationPassword) {
      throw new DriverError("INVALID_CONFIG", "Koofr requires email and applicationPassword");
    }

    const rawBaseUrl = text(storage.options?.baseUrl) || DEFAULT_KOOFR_BASE_URL;
    let baseUrl: URL;
    try {
      baseUrl = new URL(rawBaseUrl);
    } catch {
      throw new DriverError("INVALID_CONFIG", "Koofr baseUrl must be a valid URL");
    }
    if (baseUrl.protocol !== "http:" && baseUrl.protocol !== "https:") {
      throw new DriverError("INVALID_CONFIG", "Koofr baseUrl must use http or https");
    }

    return {
      storageId: storage.id,
      baseUrl,
      email,
      applicationPassword,
      mountId: text(storage.options?.mountId) || null,
      rootFolder: normalizePath(text(storage.options?.rootFolder) || "/")
    };
  }

  private remotePath(cfg: KoofrConfig, uiPath: string): string {
    return normalizePath(posix.join(cfg.rootFolder, normalizePath(uiPath)));
  }

  private buildUrl(cfg: KoofrConfig, apiPath: string, query?: Record<string, string>): URL {
    const base = `${cfg.baseUrl.origin}${cfg.baseUrl.pathname.replace(/\/+$/, "")}`;
    const url = new URL(`${base}${apiPath}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      url.searchParams.set(key, value);
    }
    return url;
  }

  private unreachable(cfg: KoofrConfig, error: unknown): DriverError {
    const tls = classifyNodeError(error);
    if (tls?.code === "TLS_ERROR") {
      return new DriverError("TLS_ERROR", `TLS error contacting ${cfg.baseUrl.host}: ${tls.message}`);
    }
    const code = (error as { code?: unknown }).code;
    return new DriverError("UNREACHABLE", `Could not reach ${cfg.baseUrl.host}${typeof code === "string" ? ` (${code})` : ""}`);
  }

  private async transport(url: URL, method: string, headers: Record<string, string>, body?: Buffer): Promise<KoofrResponse> {
    const allHeaders = body ? { ...headers, "Content-Length": String(body.length) } : headers;
    const proxy = proxyFor(url);

    if (url.protocol === "https:") {
      if (!proxy) {
        return exchange(httpsRequest(url, { method, headers: allHeaders, agent: false, timeout: REQUEST_TIMEOUT_MS }), body);
      }
      const tunnel = await openTunnel(proxy, url);
      const socket = tlsConnect({ socket: tunnel, servername: url.hostname });
      return exchange(
        httpsRequest(url, { method, headers: allHeaders, agent: false, createConnection: () => socket }),
        body
      );
    }

    if (proxy) {
      // Plain HTTP through a proxy uses the absolute-form request target.
      return exchange(
        httpRequest({
          host: proxy.hostname,
          port: Number(proxy.port || 80),
          method,
          path: url.toString(),
          headers: { ...allHeaders, Host: url.host, ...proxyAuthorization(proxy) },
          agent: false
        }),
        body
      );
    }

    return exchange(httpRequest(url, { method, headers: allHeaders, agent: false }), body);
  }

  // Sends one API call. A 429 is retried once after Retry-After; transport failures become UNREACHABLE.
  private async call(
    cfg: KoofrConfig,
    method: string,
    apiPath: string,
    options: { query?: Record<string, string>; json?: unknown; body?: Buffer } = {}
  ): Promise<KoofrResponse> {
    const url = this.buildUrl(cfg, apiPath, options.query);
    const headers: Record<string, string> = {
      Authorization: `Basic ${Buffer.from(`${cfg.email}:${cfg.applicationPassword}`).toString("base64")}`,
      "X-Koofr-Version": API_VERSION_HEADER,
      Accept: "application/json"
    };
    let body = options.body;
    if (options.json !== undefined) {
      body = Buffer.from(JSON.stringify(options.json));
      headers["Content-Type"] = "application/json";
    } else if (body) {
      headers["Content-Type"] = "application/octet-stream";
    }

    try {
      let response = await this.transport(url, method, headers, body);
      if (response.status === 429) {
        await delay(retryAfterMs(response.headers));
        response = await this.transport(url, method, headers, body);
      }
      return response;
    } catch (error) {
      if (error instanceof DriverError) {
        throw error;
      }
      throw this.unreachable(cfg, error);
    }
  }

  private ensureOk(cfg: KoofrConfig, response: KoofrResponse, context: string): void {
    if (response.status >= 200 && response.status < 300) {
      return;
    }
    const api = parseApiMessage(response.body);
    const detail = api.message ? ` ${api.message}` : "";

    if (response.status === 401) {
      throw new DriverError(
        "AUTH_FAILED",
        `${context}: Koofr rejected the login. Use an application password from Koofr preferences, not your account password.`
      );
    }
    if (response.status === 403) {
      throw new DriverError("PERMISSION_DENIED", `${context}: permission denied by Koofr.${detail}`);
    }
    if (response.status === 404) {
      throw new DriverError("PATH_NOT_FOUND", `${context}: not found on Koofr.${detail}`);
    }
    if (response.status === 429) {
      throw new DriverError("RATE_LIMITED", `${context}: Koofr is rate limiting requests. Try again in a few seconds.`);
    }
    if (response.status === 507 || /quota|space/i.test(api.code)) {
      throw new DriverError("QUOTA_EXCEEDED", `${context}: not enough free space on the Koofr mount.${detail}`);
    }
    throw new DriverError("UNKNOWN", `${context}: Koofr returned HTTP ${response.status}.${detail}`);
  }

  private async listMounts(cfg: KoofrConfig): Promise<KoofrMount[]> {
    const response = await this.call(cfg, "GET", "/api/v2.1/places");
    this.ensureOk(cfg, response, `List Koofr mounts (GET ${this.buildUrl(cfg, "/api/v2.1/places").href})`);
    return parseJson<{ places?: KoofrMount[] }>(response.body, "List Koofr mounts").places ?? [];
  }

  private async mountIdFor(cfg: KoofrConfig): Promise<string> {
    if (cfg.mountId) {
      return cfg.mountId;
    }
    const cacheKey = `${cfg.baseUrl.origin}|${cfg.email}`;
    const cached = this.primaryMountIds.get(cacheKey);
    if (cached) {
      return cached;
    }
    const mounts = await this.listMounts(cfg);
    const primary = mounts.find((mount) => mount.isPrimary) ?? mounts[0];
    if (!primary) {
      throw new DriverError("PATH_NOT_FOUND", "This Koofr account has no mounts");
    }
    this.primaryMountIds.set(cacheKey, primary.id);
    return primary.id;
  }

  private mountPath(mountId: string, suffix: string): string {
    return `/api/v2.1/mounts/${encodeURIComponent(mountId)}${suffix}`;
  }

  async init(storage: StorageConfig): Promise<ConnectionCheck> {
    const cfg = this.getConfig(storage);
    const mounts = await this.listMounts(cfg);
    if (cfg.mountId && !mounts.some((mount) => mount.id === cfg.mountId)) {
      throw new DriverError("PATH_NOT_FOUND", `Koofr mount ${cfg.mountId} is not available for this account`);
    }
    const entries = await this.list(storage, "/");
    return {
      entryCount: entries.length,
      mountOptions: mounts.map<DriverFieldOption>((mount) => ({
        label: mount.isPrimary ? `${mount.name} (primary)` : mount.name,
        value: mount.id
      }))
    };
  }

  async getDetails(storage: StorageConfig): Promise<StorageDetails> {
    const cfg = this.getConfig(storage);
    const mountId = await this.mountIdFor(cfg);
    const response = await this.call(cfg, "GET", this.mountPath(mountId, ""));
    this.ensureOk(cfg, response, "Read Koofr usage");
    const mount = parseJson<KoofrMount>(response.body, "Read Koofr usage");

    if (typeof mount.spaceTotal !== "number" || typeof mount.spaceUsed !== "number" || mount.spaceTotal <= 0) {
      return { usage: { available: false, reason: "Koofr does not report quota for this mount" } };
    }

    // spaceTotal and spaceUsed are reported in MiB (rclone's koofr backend converts them the same way).
    const totalBytes = mount.spaceTotal * MIB;
    const usedBytes = Math.min(mount.spaceUsed * MIB, totalBytes);
    return {
      usage: {
        available: true,
        totalBytes,
        usedBytes,
        freeBytes: totalBytes - usedBytes,
        usedPercent: (usedBytes / totalBytes) * 100
      }
    };
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    const cfg = this.getConfig(storage);
    const mountId = await this.mountIdFor(cfg);
    const uiPath = normalizePath(path);
    const response = await this.call(cfg, "GET", `/api/v2.1/mounts/${encodeURIComponent(mountId)}/files/list`, {
      query: { path: this.remotePath(cfg, uiPath) }
    });
    this.ensureOk(cfg, response, `List ${uiPath}`);

    const files = parseJson<{ files?: KoofrFile[] }>(response.body, `List ${uiPath}`).files ?? [];
    return files.map((file) => {
      const isFolder = file.type === "dir";
      return {
        storageId: cfg.storageId,
        path: joinUiPath(uiPath, file.name),
        name: file.name,
        type: isFolder ? "folder" : "file",
        sizeBytes: isFolder ? null : (file.size ?? 0),
        modifiedAt: typeof file.modified === "number" ? new Date(file.modified).toISOString() : undefined
      };
    });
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
        total += entry.type === "folder" ? await walk(entry.path) : (entry.sizeBytes ?? 0);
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
    const mountId = await this.mountIdFor(cfg);
    const target = this.remotePath(cfg, path);
    let current = "/";
    for (const segment of target.split("/").filter(Boolean)) {
      const parent = current;
      current = posix.join(current, segment);
      const response = await this.call(cfg, "POST", `/api/v2.1/mounts/${encodeURIComponent(mountId)}/files/folder`, {
        query: { path: parent },
        json: { name: segment }
      });
      // 409 means the folder already exists, so the walk can continue.
      if (response.status === 409) {
        continue;
      }
      this.ensureOk(cfg, response, `Create folder ${path}`);
    }
  }

  private async moveOrCopy(storage: StorageConfig, sourcePath: string, destinationPath: string, action: "move" | "copy"): Promise<void> {
    const cfg = this.getConfig(storage);
    const mountId = await this.mountIdFor(cfg);
    const response = await this.call(cfg, "PUT", this.mountPath(mountId, `/files/${action}`), {
      query: { path: this.remotePath(cfg, sourcePath) },
      json: { toMountId: mountId, toPath: this.remotePath(cfg, destinationPath) }
    });
    if (response.status === 409) {
      throw new DriverError("UNKNOWN", `Destination already exists: ${destinationPath}`);
    }
    this.ensureOk(cfg, response, `${action === "move" ? "Move" : "Copy"} ${sourcePath}`);
  }

  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.moveOrCopy(storage, sourcePath, destinationPath, "copy");
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.moveOrCopy(storage, sourcePath, destinationPath, "move");
  }

  // Koofr keeps deleted items in its trash, so remove does not destroy data immediately.
  async remove(storage: StorageConfig, path: string): Promise<void> {
    const cfg = this.getConfig(storage);
    const mountId = await this.mountIdFor(cfg);
    const response = await this.call(cfg, "DELETE", this.mountPath(mountId, "/files/remove"), {
      query: { path: this.remotePath(cfg, path) }
    });
    this.ensureOk(cfg, response, `Delete ${path}`);
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    const cfg = this.getConfig(storage);
    const mountId = await this.mountIdFor(cfg);
    const directory = this.remotePath(cfg, path);
    for (const file of files) {
      const response = await this.call(cfg, "POST", `/content/api/v2.1/mounts/${encodeURIComponent(mountId)}/files/put`, {
        query: { path: directory, filename: file.filename, overwrite: "true", autorename: "false" },
        body: file.data
      });
      this.ensureOk(cfg, response, `Upload ${file.filename}`);
    }
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    const cfg = this.getConfig(storage);
    const mountId = await this.mountIdFor(cfg);
    const response = await this.call(cfg, "GET", `/content/api/v2.1/mounts/${encodeURIComponent(mountId)}/files/get`, {
      query: { path: this.remotePath(cfg, path) }
    });
    this.ensureOk(cfg, response, `Download ${path}`);
    return response.body;
  }
}
