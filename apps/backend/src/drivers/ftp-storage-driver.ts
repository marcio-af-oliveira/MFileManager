import { posix } from "node:path";
import { Readable, Writable } from "node:stream";
import { Client } from "basic-ftp";
import type { ExternalMount, FileSystemEntry, StorageConfig, StorageUsage } from "@mfm/shared";
import type { SearchOptions, StorageDriver } from "./storage-driver.js";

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

export class FtpStorageDriver implements StorageDriver {
  provider = "ftp" as const;

  private async downloadBuffer(client: Client, remotePath: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        callback();
      }
    });
    await client.downloadTo(sink, remotePath);
    return Buffer.concat(chunks);
  }

  private getConnectionOptions(storage: StorageConfig) {
    const host = String(storage.options?.host ?? "").trim();
    const port = Number(storage.options?.port ?? 21);
    const user = String(storage.options?.username ?? "").trim();
    const password = String(storage.options?.password ?? "");
    const secure = Boolean(storage.options?.secure ?? false);

    if (!host || !user || !password) {
      throw new Error("FTP requires host, username and password");
    }

    return { host, port, user, password, secure };
  }

  private getRootPath(storage: StorageConfig): string {
    return normalizePath(String(storage.options?.rootPath ?? "/"));
  }

  private toRemotePath(storage: StorageConfig, path: string): string {
    const rootPath = this.getRootPath(storage);
    const requested = normalizePath(path);
    return rootPath === "/" ? requested : normalizePath(posix.join(rootPath, requested));
  }

  private toUiPath(storage: StorageConfig, remotePath: string): string {
    const rootPath = this.getRootPath(storage);
    const normalized = normalizePath(remotePath);
    if (rootPath === "/") return normalized;
    if (normalized === rootPath) return "/";
    if (normalized.startsWith(`${rootPath}/`)) {
      return normalizePath(normalized.slice(rootPath.length));
    }
    return normalized;
  }

  private async withClient<T>(storage: StorageConfig, work: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client(20000);
    await client.access(this.getConnectionOptions(storage));
    try {
      return await work(client);
    } finally {
      client.close();
    }
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    return this.withClient(storage, async (client) => {
      const remotePath = this.toRemotePath(storage, path);
      const list = await client.list(remotePath);
      const uiBase = this.toUiPath(storage, remotePath);
      return list.map((item) => ({
        storageId: storage.id,
        path: joinPath(uiBase, item.name),
        name: item.name,
        type: item.type === 2 ? "folder" : "file",
        sizeBytes: item.type === 2 ? null : Number(item.size ?? 0),
        modifiedAt: item.modifiedAt?.toISOString()
      }));
    });
  }

  async usage(storage: StorageConfig): Promise<StorageUsage> {
    return this.withClient(storage, async (client) => {
      await client.list(this.getRootPath(storage));
      return usageUnavailable;
    });
  }

  async mounts(_storage: StorageConfig): Promise<ExternalMount[]> {
    return [];
  }

  async folderSize(storage: StorageConfig, path: string): Promise<number> {
    return this.withClient(storage, async (client) => {
      const walk = async (remotePath: string): Promise<number> => {
        const items = await client.list(remotePath);
        let total = 0;
        for (const item of items) {
          const childPath = normalizePath(posix.join(remotePath, item.name));
          if (item.type === 2) {
            total += await walk(childPath);
          } else {
            total += Number(item.size ?? 0);
          }
        }
        return total;
      };
      return walk(this.toRemotePath(storage, path));
    });
  }

  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    return this.withClient(storage, async (client) => {
      const start = this.toRemotePath(storage, options.path ?? "/");
      const needle = options.query.trim().toLowerCase();
      const limit = options.limit ?? 100;
      const type = options.type ?? "all";
      const results: FileSystemEntry[] = [];

      const walk = async (remotePath: string): Promise<void> => {
        if (results.length >= limit) return;
        const items = await client.list(remotePath);
        const uiBase = this.toUiPath(storage, remotePath);

        for (const item of items) {
          if (results.length >= limit) return;
          const isFolder = item.type === 2;
          const entry: FileSystemEntry = {
            storageId: storage.id,
            path: joinPath(uiBase, item.name),
            name: item.name,
            type: isFolder ? "folder" : "file",
            sizeBytes: isFolder ? null : Number(item.size ?? 0),
            modifiedAt: item.modifiedAt?.toISOString()
          };

          const matchesType = type === "all" || (type === "folders" && isFolder) || (type === "files" && !isFolder);
          if (entry.name.toLowerCase().includes(needle) && matchesType) {
            results.push(entry);
          }

          if (isFolder) {
            await walk(this.toRemotePath(storage, entry.path));
          }
        }
      };

      await walk(start);
      return results;
    });
  }

  async mkdir(storage: StorageConfig, path: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      await client.ensureDir(this.toRemotePath(storage, path));
    });
  }

  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      const copyRecursive = async (sourceRemote: string, destinationRemote: string): Promise<void> => {
        const sourceList = await client.list(sourceRemote).catch(() => null);
        if (sourceList) {
          await client.ensureDir(destinationRemote);
          for (const item of sourceList) {
            await copyRecursive(normalizePath(posix.join(sourceRemote, item.name)), normalizePath(posix.join(destinationRemote, item.name)));
          }
          return;
        }

        const content = await this.downloadBuffer(client, sourceRemote);
        await client.uploadFrom(Readable.from(content), destinationRemote);
      };

      await copyRecursive(this.toRemotePath(storage, sourcePath), this.toRemotePath(storage, destinationPath));
    });
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      await client.rename(this.toRemotePath(storage, sourcePath), this.toRemotePath(storage, destinationPath));
    });
  }

  async remove(storage: StorageConfig, path: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      const remote = this.toRemotePath(storage, path);
      await client.removeDir(remote).catch(async () => {
        await client.remove(remote);
      });
    });
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    await this.withClient(storage, async (client) => {
      const remoteDir = this.toRemotePath(storage, path);
      await client.ensureDir(remoteDir);
      for (const file of files) {
        const remotePath = normalizePath(posix.join(remoteDir, file.filename));
        await client.uploadFrom(Readable.from(file.data), remotePath);
      }
    });
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    return this.withClient(storage, async (client) => {
      return this.downloadBuffer(client, this.toRemotePath(storage, path));
    });
  }
}
