import { createHash } from "node:crypto";
import { posix } from "node:path";
import SftpClient from "ssh2-sftp-client";
import type { ExternalMount, FileSystemEntry, StorageConfig, StorageDetails, StorageUsage } from "@mfm/shared";
import { DriverError, classifyNodeError, describeError, toDriverError } from "./driver-error.js";
import type { ConnectionCheck, SearchOptions, StorageDriver } from "./storage-driver.js";

// Raw SFTP objects exposed by ssh2-sftp-client's `sftp` property (ssh2 SFTPWrapper).
interface RawAttrs {
  mode?: number;
  size?: number;
  mtime?: number;
}

interface RawDirEntry {
  filename: string;
  longname: string;
  attrs: RawAttrs;
}

interface StatVfs {
  f_frsize: number;
  f_blocks: number;
  f_bavail: number;
  f_bfree: number;
}

interface RawSftp {
  readdir(path: string, cb: (err: Error | undefined, list: RawDirEntry[]) => void): void;
  ext_openssh_statvfs(path: string, cb: (err: Error | undefined, stats: StatVfs) => void): void;
}

const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;
const KEEPALIVE_INTERVAL_MS = 10_000;
const KEEPALIVE_COUNT_MAX = 3;

const toSftpError = (error: unknown): DriverError => {
  if (error instanceof DriverError) {
    return error;
  }
  const detail = describeError(error);
  const info = error as { level?: unknown; code?: unknown } | null;
  if (info?.level === "client-authentication") {
    return new DriverError("AUTH_FAILED", `SFTP authentication failed: ${detail}. Check username, password or private key.`);
  }
  if (info?.level === "client-timeout") {
    return new DriverError("UNREACHABLE", `SFTP connection timed out: ${detail}`);
  }
  if (info?.code === 2 || /no such file/i.test(detail)) {
    return new DriverError("PATH_NOT_FOUND", `SFTP path not found: ${detail}`);
  }
  if (info?.code === 3 || /permission denied/i.test(detail)) {
    return new DriverError("PERMISSION_DENIED", `SFTP permission denied: ${detail}`);
  }
  return classifyNodeError(error) ?? new DriverError("UNKNOWN", detail);
};

// True when the failure means the session is gone and a fresh connection may succeed.
const isConnectionLost = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "ECONNRESET" || code === "EPIPE") {
    return true;
  }
  return /No SFTP connection|Connection lost|No response from server|socket has been ended|connection.*closed/i.test(describeError(error));
};

interface SftpListItem {
  name: string;
  type: string;
  size: number;
  modifyTime: number;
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

const joinPath = (base: string, leaf: string): string => {
  const left = normalizePath(base);
  return normalizePath(posix.join(left, leaf));
};

const toIso = (unixMs: number): string | undefined => {
  if (!unixMs || Number.isNaN(unixMs)) {
    return undefined;
  }
  return new Date(unixMs).toISOString();
};

export class SftpStorageDriver implements StorageDriver {
  provider = "sftp" as const;

  private getConnectionOptions(storage: StorageConfig): Record<string, unknown> {
    const host = String(storage.options?.host ?? "").trim();
    const portRaw = Number(storage.options?.port ?? 22);
    const username = String(storage.options?.username ?? "").trim();
    const password = String(storage.options?.password ?? "");
    const privateKey = String(storage.options?.privateKey ?? "");
    const passphrase = String(storage.options?.passphrase ?? "");

    if (!host || !username) {
      throw new DriverError("INVALID_CONFIG", "SFTP requires host and username");
    }

    if (!password && !privateKey) {
      throw new DriverError("INVALID_CONFIG", "SFTP requires password or privateKey");
    }

    if (!Number.isInteger(portRaw) || portRaw < 1 || portRaw > 65535) {
      throw new DriverError("INVALID_CONFIG", "SFTP port must be an integer between 1 and 65535");
    }

    const options: Record<string, unknown> = {
      host,
      port: portRaw,
      username,
      readyTimeout: 20000,
      keepaliveInterval: KEEPALIVE_INTERVAL_MS,
      keepaliveCountMax: KEEPALIVE_COUNT_MAX
    };

    if (password) {
      options.password = password;
    }

    if (privateKey) {
      options.privateKey = privateKey;
      if (passphrase) {
        options.passphrase = passphrase;
      }
    }

    return options;
  }

  private getRootPath(storage: StorageConfig): string {
    return normalizePath(String(storage.options?.rootPath ?? "/"));
  }

  private toRemotePath(storage: StorageConfig, path: string): string {
    const root = this.getRootPath(storage);
    const requested = normalizePath(path);
    return root === "/" ? requested : normalizePath(posix.join(root, requested));
  }

  private toUiPath(storage: StorageConfig, remotePath: string): string {
    const root = this.getRootPath(storage);
    const normalizedRemote = normalizePath(remotePath);

    if (root === "/") {
      return normalizedRemote;
    }

    if (normalizedRemote === root) {
      return "/";
    }

    if (normalizedRemote.startsWith(`${root}/`)) {
      return normalizePath(normalizedRemote.slice(root.length));
    }

    return normalizedRemote;
  }

  // One persistent session per storage. Rebuilt when the connection settings change or the link drops.
  private readonly sessions = new Map<string, { key: string; client: SftpClient; ready: Promise<SftpClient> }>();

  private forgetSession(storageId: string, client: SftpClient): void {
    if (this.sessions.get(storageId)?.client === client) {
      this.sessions.delete(storageId);
    }
    client.end().catch(() => undefined);
  }

  private getSessionClient(storage: StorageConfig): Promise<SftpClient> {
    const options = this.getConnectionOptions(storage);
    const key = createHash("sha256").update(JSON.stringify(options)).digest("hex");
    const current = this.sessions.get(storage.id);
    if (current && current.key === key) {
      return current.ready;
    }
    if (current) {
      this.forgetSession(storage.id, current.client);
    }

    const client = new SftpClient();
    const ready = client.connect(options).then(
      () => client,
      (error: unknown) => {
        this.forgetSession(storage.id, client);
        throw toSftpError(error);
      }
    );
    this.sessions.set(storage.id, { key, client, ready });
    const drop = () => this.forgetSession(storage.id, client);
    client.on("end", drop);
    client.on("close", drop);
    client.on("error", drop);
    return ready;
  }

  private async withClient<T>(storage: StorageConfig, operation: (client: SftpClient) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const client = await this.getSessionClient(storage);
      try {
        return await operation(client);
      } catch (error) {
        if (attempt > 1 || !isConnectionLost(error)) {
          throw toSftpError(error);
        }
        // The session dropped: discard it and run the operation once more on a fresh connection.
        this.forgetSession(storage.id, client);
      }
    }
  }

  private async readDirectory(client: SftpClient, remotePath: string): Promise<RawDirEntry[]> {
    const sftp = (client as unknown as { sftp?: RawSftp }).sftp;
    if (!sftp) {
      throw new Error("No SFTP connection available");
    }
    return new Promise((resolve, reject) => {
      sftp.readdir(remotePath, (error, list) => (error ? reject(error) : resolve(list)));
    });
  }

  // Folder vs file comes from the mode bits in the attributes. Symlinks are followed once.
  private async isFolder(client: SftpClient, parentRemote: string, item: RawDirEntry): Promise<boolean> {
    if (item.attrs.mode === undefined) {
      return item.longname.startsWith("d");
    }
    const kind = item.attrs.mode & S_IFMT;
    if (kind === S_IFDIR) {
      return true;
    }
    if (kind !== S_IFLNK) {
      return false;
    }
    try {
      const target = (await client.stat(joinPath(parentRemote, item.filename))) as { isDirectory: boolean };
      return target.isDirectory;
    } catch {
      return false;
    }
  }

  private mapEntry(storage: StorageConfig, parentPath: string, item: SftpListItem): FileSystemEntry {
    const uiPath = joinPath(parentPath, item.name);
    return {
      storageId: storage.id,
      path: uiPath,
      name: item.name,
      type: item.type === "d" ? "folder" : "file",
      sizeBytes: item.type === "d" ? null : Number(item.size ?? 0),
      modifiedAt: toIso(Number(item.modifyTime))
    };
  }

  async init(storage: StorageConfig): Promise<ConnectionCheck> {
    const entries = await this.list(storage, "/");
    return { entryCount: entries.length };
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    const uiPath = normalizePath(path);
    return this.withClient(storage, async (client) => {
      const remotePath = this.toRemotePath(storage, uiPath);
      const items = await this.readDirectory(client, remotePath);
      const entries: FileSystemEntry[] = [];
      for (const item of items) {
        if (item.filename === "." || item.filename === "..") {
          continue;
        }
        const folder = await this.isFolder(client, remotePath, item);
        entries.push({
          storageId: storage.id,
          path: joinPath(uiPath, item.filename),
          name: item.filename,
          type: folder ? "folder" : "file",
          sizeBytes: folder ? null : Number(item.attrs.size ?? 0),
          modifiedAt: toIso(Number(item.attrs.mtime ?? 0) * 1000)
        });
      }
      return entries;
    });
  }

  // Uses the OpenSSH statvfs@openssh.com extension. Servers without it report `available: false`.
  async getDetails(storage: StorageConfig): Promise<StorageDetails> {
    const rootPath = this.getRootPath(storage);
    const unavailable = (reason: string): StorageDetails => ({ usage: { available: false, reason } });

    return this.withClient(storage, async (client) => {
      const sftp = (client as unknown as { sftp?: RawSftp }).sftp;
      if (!sftp) {
        return unavailable("SFTP session is not connected");
      }

      let stats: StatVfs;
      try {
        stats = await new Promise<StatVfs>((resolve, reject) => {
          sftp.ext_openssh_statvfs(rootPath, (error, result) => (error ? reject(error) : resolve(result)));
        });
      } catch (error) {
        return unavailable(`Server does not provide statvfs@openssh.com: ${describeError(error)}`);
      }

      const blockSize = Number(stats.f_frsize);
      const total = Number(stats.f_blocks) * blockSize;
      const free = Number(stats.f_bavail) * blockSize;
      const used = total - Number(stats.f_bfree) * blockSize;
      if (!(total > 0)) {
        return unavailable("Server reported a filesystem size of zero");
      }
      const denominator = used + free;
      return {
        usage: {
          available: true,
          totalBytes: total,
          usedBytes: used,
          freeBytes: free,
          usedPercent: denominator > 0 ? (used / denominator) * 100 : 0
        }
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
    return this.withClient(storage, async (client) => {
      const walk = async (remotePath: string): Promise<number> => {
        const kind = await client.exists(remotePath);
        if (!kind) {
          return 0;
        }
        if (kind !== "d") {
          const info = await client.stat(remotePath);
          return Number(info.size ?? 0);
        }

        const children = (await client.list(remotePath)) as SftpListItem[];
        let total = 0;
        for (const child of children) {
          const childPath = joinPath(remotePath, child.name);
          if (child.type === "d") {
            total += await walk(childPath);
          } else {
            total += Number(child.size ?? 0);
          }
        }
        return total;
      };

      return walk(this.toRemotePath(storage, path));
    });
  }

  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    return this.withClient(storage, async (client) => {
      const startPath = options.path ?? "/";
      const startRemotePath = this.toRemotePath(storage, startPath);
      const needle = options.query.trim().toLowerCase();
      const limit = options.limit ?? 100;
      const type = options.type ?? "all";
      const results: FileSystemEntry[] = [];

      const walk = async (remotePath: string): Promise<void> => {
        if (results.length >= limit) {
          return;
        }

        const list = (await client.list(remotePath)) as SftpListItem[];
        const uiParentPath = this.toUiPath(storage, remotePath);

        for (const item of list) {
          if (results.length >= limit) {
            return;
          }

          const entry = this.mapEntry(storage, uiParentPath, item);
          const isFolder = entry.type === "folder";
          const matchesType = type === "all" || (type === "folders" && isFolder) || (type === "files" && !isFolder);

          if (entry.name.toLowerCase().includes(needle) && matchesType) {
            results.push(entry);
          }

          if (isFolder) {
            await walk(this.toRemotePath(storage, entry.path));
          }
        }
      };

      await walk(startRemotePath);
      return results;
    });
  }

  async mkdir(storage: StorageConfig, path: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      const remotePath = this.toRemotePath(storage, path);
      await client.mkdir(remotePath, true);
    });
  }

  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      const sourceRemote = this.toRemotePath(storage, sourcePath);
      const destinationRemote = this.toRemotePath(storage, destinationPath);

      const copyRecursive = async (src: string, dst: string): Promise<void> => {
        const kind = await client.exists(src);
        if (!kind) {
          throw new Error(`SFTP source path not found: ${sourcePath}`);
        }

        if (kind === "d") {
          await client.mkdir(dst, true);
          const items = (await client.list(src)) as SftpListItem[];
          for (const item of items) {
            await copyRecursive(joinPath(src, item.name), joinPath(dst, item.name));
          }
          return;
        }

        const content = await client.get(src);
        if (!(content instanceof Buffer)) {
          throw new Error("SFTP file copy failed to read source buffer");
        }
        await client.put(content, dst);
      };

      await copyRecursive(sourceRemote, destinationRemote);
    });
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      const sourceRemote = this.toRemotePath(storage, sourcePath);
      const destinationRemote = this.toRemotePath(storage, destinationPath);
      await client.rename(sourceRemote, destinationRemote);
    });
  }

  async remove(storage: StorageConfig, path: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      const remotePath = this.toRemotePath(storage, path);

      const removeRecursive = async (target: string): Promise<void> => {
        const kind = await client.exists(target);
        if (!kind) {
          return;
        }

        if (kind !== "d") {
          await client.delete(target);
          return;
        }

        const items = (await client.list(target)) as SftpListItem[];
        for (const item of items) {
          await removeRecursive(joinPath(target, item.name));
        }
        await client.rmdir(target, false);
      };

      await removeRecursive(remotePath);
    });
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    await this.withClient(storage, async (client) => {
      const remoteDir = this.toRemotePath(storage, path);
      await client.mkdir(remoteDir, true);
      for (const file of files) {
        const remotePath = joinPath(remoteDir, file.filename);
        await client.put(file.data, remotePath);
      }
    });
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    return this.withClient(storage, async (client) => {
      const remotePath = this.toRemotePath(storage, path);
      const content = await client.get(remotePath);
      if (!(content instanceof Buffer)) {
        throw new Error("SFTP download did not return file buffer");
      }
      return content;
    });
  }
}
