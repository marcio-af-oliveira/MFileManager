import { posix } from "node:path";
import type { ExternalMount, FileSystemEntry, StorageConfig, StorageDetails, StorageUsage } from "@mfm/shared";
import { DriverError, classifyNodeError, describeError, toDriverError, type DriverErrorCode } from "./driver-error.js";
import { buildDriveList, normalizeMountPath, type DriveCandidate } from "../utils/drives.js";
import type { ArchiveJob, ConnectionCheck, SearchOptions, StorageDriver } from "./storage-driver.js";

const DEFAULT_PORT = 7070;
const REQUEST_TIMEOUT_MS = 30_000;

// Wire types returned by fm-agent (agent/internal/server).
interface AgentEntry {
  path: string;
  name: string;
  type: "file" | "folder";
  sizeBytes: number;
  modifiedAt: string;
}

interface AgentDrive {
  mountPath: string;
  fsType?: string;
  // Device the filesystem lives on. Bind mounts of one filesystem report the same source.
  source?: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  errorMessage?: string;
}

interface AgentUsage {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
}

interface AgentConnection {
  baseUrl: URL;
  token: string;
  // Configured root on the agent (for example /srv/data). Every file path is relative to it.
  root: string;
}

const CODE_MAP: Record<string, DriverErrorCode> = {
  AUTH_FAILED: "AUTH_FAILED",
  PERMISSION_DENIED: "PERMISSION_DENIED",
  PATH_NOT_FOUND: "PATH_NOT_FOUND",
  ROOT_NOT_FOUND: "INVALID_CONFIG"
};

const STATUS_MAP: Record<number, DriverErrorCode> = {
  401: "AUTH_FAILED",
  403: "PERMISSION_DENIED",
  404: "PATH_NOT_FOUND"
};

const readConnection = (storage: StorageConfig): AgentConnection => {
  const host = String(storage.options?.host ?? "").trim();
  const token = String(storage.options?.token ?? "").trim();
  const root = String(storage.options?.rootPath ?? "").trim();
  const port = Number(storage.options?.port ?? DEFAULT_PORT);
  const useTls = storage.options?.useTls === true;

  if (!host) {
    throw new DriverError("INVALID_CONFIG", "Agent requires host");
  }
  if (/[/\s]/.test(host)) {
    throw new DriverError("INVALID_CONFIG", "Agent host must be a host name or IP address, without scheme or path");
  }
  if (!token) {
    throw new DriverError("INVALID_CONFIG", "Agent requires token");
  }
  if (!root) {
    throw new DriverError("INVALID_CONFIG", "Agent requires rootPath, a root configured on the agent");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new DriverError("INVALID_CONFIG", "Agent port must be an integer between 1 and 65535");
  }

  const hostPart = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  try {
    return { baseUrl: new URL(`${useTls ? "https" : "http"}://${hostPart}:${port}`), token, root };
  } catch {
    throw new DriverError("INVALID_CONFIG", `Agent host ${host} is not a valid address`);
  }
};

// Agent paths are always absolute and normalised, so ".." cannot escape the root.
const virtualPath = (path: string): string => posix.normalize(`/${path}`);

const toFileEntries = (storageId: string, entries: AgentEntry[]): FileSystemEntry[] =>
  entries.map((entry) => ({
    storageId,
    path: entry.path,
    name: entry.name,
    type: entry.type,
    sizeBytes: entry.type === "file" ? entry.sizeBytes : null,
    modifiedAt: entry.modifiedAt
  }));

const connectionError = (error: unknown, conn: AgentConnection): DriverError => {
  if (error instanceof DriverError) {
    return error;
  }
  const target = conn.baseUrl.host;
  const name = (error as { name?: unknown } | null)?.name;
  if (name === "TimeoutError" || name === "AbortError") {
    return new DriverError("UNREACHABLE", `Agent at ${target} did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds`);
  }
  const cause = (error as { cause?: unknown } | null)?.cause ?? error;
  const code = (cause as { code?: unknown } | null)?.code;
  if (typeof code === "string" && code.startsWith("UNABLE_TO_VERIFY")) {
    return new DriverError("TLS_ERROR", `TLS error (${code}) talking to agent at ${target}: certificate is not trusted`);
  }
  return classifyNodeError(cause) ?? new DriverError("UNREACHABLE", `Cannot reach agent at ${target}: ${describeError(cause)}`);
};

const agentError = async (response: Response): Promise<DriverError> => {
  const payload = (await response.json().catch(() => null)) as { code?: string; message?: string } | null;
  const detail = payload?.message ?? `HTTP ${response.status}`;
  const code = (payload?.code && CODE_MAP[payload.code]) || STATUS_MAP[response.status] || "UNKNOWN";
  return new DriverError(code, `Agent: ${detail}`);
};

const send = async (
  conn: AgentConnection,
  method: string,
  route: string,
  options: { query?: Record<string, string>; json?: unknown; body?: Buffer; timeoutMs?: number } = {}
): Promise<Response> => {
  const url = new URL(route, conn.baseUrl);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(key, value);
  }

  const headers: Record<string, string> = { Authorization: `Bearer ${conn.token}` };
  let body: string | Uint8Array<ArrayBuffer> | undefined;
  if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/octet-stream";
    body = Uint8Array.from(options.body);
  }

  let response: Response;
  try {
    response = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw connectionError(error, conn);
  }
  if (!response.ok) {
    throw await agentError(response);
  }
  return response;
};

const readUsage = async (conn: AgentConnection): Promise<StorageUsage> => {
  const response = await send(conn, "GET", "/v1/fs/usage", { query: { root: conn.root } });
  const figures = (await response.json()) as AgentUsage;
  return {
    totalBytes: figures.totalBytes,
    usedBytes: figures.usedBytes,
    freeBytes: figures.freeBytes,
    usedPercent: figures.totalBytes > 0 ? (figures.usedBytes / figures.totalBytes) * 100 : null
  };
};

export class AgentStorageDriver implements StorageDriver {
  provider = "agent" as const;

  async init(storage: StorageConfig): Promise<ConnectionCheck> {
    const conn = readConnection(storage);
    // Health checks the token. The listing confirms the configured root exists on the agent.
    await send(conn, "GET", "/v1/health");
    const entries = await this.list(storage, "/");
    return { entryCount: entries.length };
  }

  async getDetails(storage: StorageConfig): Promise<StorageDetails> {
    try {
      const usage = await readUsage(readConnection(storage));
      return {
        usage: {
          available: true,
          totalBytes: usage.totalBytes ?? 0,
          usedBytes: usage.usedBytes ?? 0,
          freeBytes: usage.freeBytes ?? 0,
          usedPercent: usage.usedPercent ?? 0
        }
      };
    } catch (error) {
      return { usage: { available: false, reason: toDriverError(error).message } };
    }
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    const conn = readConnection(storage);
    const response = await send(conn, "GET", "/v1/fs/list", { query: { root: conn.root, path: virtualPath(path) } });
    return toFileEntries(storage.id, (await response.json()) as AgentEntry[]);
  }

  async usage(storage: StorageConfig): Promise<StorageUsage> {
    return readUsage(readConnection(storage));
  }

  async mounts(storage: StorageConfig): Promise<ExternalMount[]> {
    const conn = readConnection(storage);
    const response = await send(conn, "GET", "/v1/drives");
    const drives = (await response.json()) as AgentDrive[];
    const toCandidate = (drive: AgentDrive, label: string): DriveCandidate => {
      const failed = drive.errorMessage !== undefined;
      return {
        mountPath: drive.mountPath,
        identity: drive.source ? `dev:${drive.source}` : `path:${normalizeMountPath(drive.mountPath)}`,
        label,
        totalBytes: failed ? null : drive.totalBytes,
        usedBytes: failed ? null : drive.usedBytes,
        freeBytes: failed ? null : drive.freeBytes
      };
    };
    // The storage root is one of the agent's served roots. Its drive is the system drive.
    const systemDrive = drives.find((drive) => normalizeMountPath(drive.mountPath) === normalizeMountPath(conn.root));
    return buildDriveList({
      system: systemDrive ? toCandidate(systemDrive, "System") : null,
      candidates: drives.map((drive) => toCandidate(drive, posix.basename(drive.mountPath) || drive.mountPath)),
      externalRoots: ["/"]
    });
  }

  async folderSize(storage: StorageConfig, path: string): Promise<number> {
    const conn = readConnection(storage);
    const response = await send(conn, "GET", "/v1/fs/size", { query: { root: conn.root, path: virtualPath(path) } });
    const body = (await response.json()) as { sizeBytes: number };
    return body.sizeBytes;
  }

  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    const query = options.query.trim();
    if (!query) {
      return [];
    }
    const conn = readConnection(storage);
    const response = await send(conn, "GET", "/v1/fs/search", {
      query: {
        root: conn.root,
        path: virtualPath(options.path ?? "/"),
        q: query,
        type: options.type ?? "all",
        limit: String(options.limit ?? 100)
      }
    });
    return toFileEntries(storage.id, (await response.json()) as AgentEntry[]);
  }

  async mkdir(storage: StorageConfig, path: string): Promise<void> {
    const conn = readConnection(storage);
    await send(conn, "POST", "/v1/fs/mkdir", { query: { root: conn.root, path: virtualPath(path) } });
  }

  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const conn = readConnection(storage);
    await send(conn, "POST", "/v1/fs/copy", {
      query: { root: conn.root },
      json: { from: virtualPath(sourcePath), to: virtualPath(destinationPath) }
    });
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const conn = readConnection(storage);
    await send(conn, "POST", "/v1/fs/move", {
      query: { root: conn.root },
      json: { from: virtualPath(sourcePath), to: virtualPath(destinationPath) }
    });
  }

  async remove(storage: StorageConfig, path: string): Promise<void> {
    const conn = readConnection(storage);
    await send(conn, "DELETE", "/v1/fs/remove", { query: { root: conn.root, path: virtualPath(path) } });
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    const conn = readConnection(storage);
    const folder = virtualPath(path);
    for (const file of files) {
      await send(conn, "PUT", "/v1/fs/write", {
        query: { root: conn.root, path: posix.join(folder, posix.basename(file.filename)) },
        body: file.data
      });
    }
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    const conn = readConnection(storage);
    const response = await send(conn, "GET", "/v1/fs/read", { query: { root: conn.root, path: virtualPath(path) } });
    return Buffer.from(await response.arrayBuffer());
  }

  // The agent builds and unpacks archives itself, so file data never leaves the storage machine.
  // The work runs as a job on the agent; poll() reports its byte progress.
  async compress(storage: StorageConfig, sources: string[], destinationPath: string): Promise<ArchiveJob> {
    const conn = readConnection(storage);
    const response = await send(conn, "POST", "/v1/fs/compress", {
      query: { root: conn.root },
      json: { sources: sources.map(virtualPath), to: virtualPath(destinationPath) }
    });
    const { jobId } = (await response.json()) as { jobId: string };
    return this.pollArchiveJob(conn, jobId);
  }

  async extract(storage: StorageConfig, archivePath: string, destinationPath: string): Promise<ArchiveJob> {
    const conn = readConnection(storage);
    const response = await send(conn, "POST", "/v1/fs/extract", {
      query: { root: conn.root },
      json: { archive: virtualPath(archivePath), to: virtualPath(destinationPath) }
    });
    const { jobId } = (await response.json()) as { jobId: string };
    return this.pollArchiveJob(conn, jobId);
  }

  private async pollArchiveJob(conn: AgentConnection, jobId: string): Promise<ArchiveJob> {
    return {
      poll: async () => {
        const response = await send(conn, "GET", "/v1/fs/jobs", { query: { id: jobId } });
        const body = (await response.json()) as {
          status: string;
          processedBytes: number;
          totalBytes: number;
          error?: string;
        };
        return {
          status: body.status === "completed" || body.status === "failed" ? body.status : "running",
          processedBytes: body.processedBytes,
          totalBytes: body.totalBytes,
          error: body.error
        };
      }
    };
  }
}
