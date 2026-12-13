import { posix } from "node:path";
import SMB2 from "smb2";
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

export class SmbStorageDriver implements StorageDriver {
  provider = "smb" as const;

  private createClient(storage: StorageConfig): SMB2 {
    const host = String(storage.options?.host ?? "").trim();
    const share = String(storage.options?.share ?? "").trim();
    const username = String(storage.options?.username ?? "").trim();
    const password = String(storage.options?.password ?? "");
    const domain = String(storage.options?.domain ?? "").trim();

    if (!host || !share || !username || !password) {
      throw new Error("SMB requires host, share, username and password");
    }

    return new SMB2({
      share: `\\\\${host}\\${share}`,
      domain: domain || undefined,
      username,
      password,
      autoCloseTimeout: 10000
    });
  }

  private getRootPath(storage: StorageConfig): string {
    return normalizePath(String(storage.options?.rootPath ?? "/"));
  }

  private toSmbPath(storage: StorageConfig, path: string): string {
    const rootPath = this.getRootPath(storage);
    const requested = normalizePath(path);
    const absolute = rootPath === "/" ? requested : normalizePath(posix.join(rootPath, requested));
    return absolute.replace(/^\//, "").replace(/\//g, "\\");
  }

  private toUiPath(storage: StorageConfig, smbPath: string): string {
    const rootPath = this.getRootPath(storage);
    const absolute = normalizePath(`/${smbPath.replace(/\\/g, "/")}`);
    if (rootPath === "/") return absolute;
    if (absolute === rootPath) return "/";
    if (absolute.startsWith(`${rootPath}/`)) {
      return normalizePath(absolute.slice(rootPath.length));
    }
    return absolute;
  }

  private async withClient<T>(storage: StorageConfig, work: (client: SMB2) => Promise<T>): Promise<T> {
    const client = this.createClient(storage);
    try {
      return await work(client);
    } finally {
      client.close();
    }
  }

  private async readdir(client: SMB2, path: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      client.readdir(path, (error: Error | null, files?: string[]) => {
        if (error) {
          reject(error);
          return;
        }
        resolve((files ?? []) as string[]);
      });
    });
  }

  private async stat(client: SMB2, path: string): Promise<{ isDirectory(): boolean; size: number; mtime?: Date }> {
    return new Promise((resolve, reject) => {
      client.stat(path, (error: Error | null, info?: { isDirectory(): boolean; size: number; mtime?: Date }) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(info as { isDirectory(): boolean; size: number; mtime?: Date });
      });
    });
  }

  private async mkdirInternal(client: SMB2, path: string): Promise<void> {
    return new Promise((resolve, reject) => {
      client.mkdir(path, (error: Error | null) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  private async unlink(client: SMB2, path: string): Promise<void> {
    return new Promise((resolve, reject) => {
      client.unlink(path, (error: Error | null) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  private async rmdir(client: SMB2, path: string): Promise<void> {
    return new Promise((resolve, reject) => {
      client.rmdir(path, (error: Error | null) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  private async readFile(client: SMB2, path: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      client.readFile(path, (error: Error | null, data?: Buffer) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(data as Buffer);
      });
    });
  }

  private async writeFile(client: SMB2, path: string, data: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      client.writeFile(path, data, (error: Error | null) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  private async rename(client: SMB2, source: string, destination: string): Promise<void> {
    return new Promise((resolve, reject) => {
      client.rename(source, destination, (error: Error | null) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  private async ensureDir(client: SMB2, path: string): Promise<void> {
    const parts = path.split("\\").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}\\${part}` : part;
      try {
        const info = await this.stat(client, current);
        if (!info.isDirectory()) {
          throw new Error(`${current} is not a directory`);
        }
      } catch {
        await this.mkdirInternal(client, current);
      }
    }
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    return this.withClient(storage, async (client) => {
      const smbBase = this.toSmbPath(storage, path);
      const names = await this.readdir(client, smbBase);
      const uiBase = normalizePath(path);

      const items = await Promise.all(
        names.map(async (name) => {
          const smbPath = smbBase ? `${smbBase}\\${name}` : name;
          const info = await this.stat(client, smbPath);
          return {
            storageId: storage.id,
            path: joinPath(uiBase, name),
            name,
            type: info.isDirectory() ? "folder" : "file",
            sizeBytes: info.isDirectory() ? null : Number(info.size ?? 0),
            modifiedAt: info.mtime?.toISOString()
          } as FileSystemEntry;
        })
      );

      return items;
    });
  }

  async usage(storage: StorageConfig): Promise<StorageUsage> {
    return this.withClient(storage, async (client) => {
      const root = this.toSmbPath(storage, "/");
      await this.readdir(client, root);
      return usageUnavailable;
    });
  }

  async mounts(_storage: StorageConfig): Promise<ExternalMount[]> {
    return [];
  }

  async folderSize(storage: StorageConfig, path: string): Promise<number> {
    return this.withClient(storage, async (client) => {
      const walk = async (target: string): Promise<number> => {
        const info = await this.stat(client, target);
        if (!info.isDirectory()) {
          return Number(info.size ?? 0);
        }
        const names = await this.readdir(client, target);
        let total = 0;
        for (const name of names) {
          const child = target ? `${target}\\${name}` : name;
          total += await walk(child);
        }
        return total;
      };

      return walk(this.toSmbPath(storage, path));
    });
  }

  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    return this.withClient(storage, async (client) => {
      const start = this.toSmbPath(storage, options.path ?? "/");
      const needle = options.query.trim().toLowerCase();
      const limit = options.limit ?? 100;
      const type = options.type ?? "all";
      const results: FileSystemEntry[] = [];

      const walk = async (target: string): Promise<void> => {
        if (results.length >= limit) return;
        const names = await this.readdir(client, target);
        const uiBase = this.toUiPath(storage, target);

        for (const name of names) {
          if (results.length >= limit) return;
          const child = target ? `${target}\\${name}` : name;
          const info = await this.stat(client, child);
          const isFolder = info.isDirectory();
          const entry: FileSystemEntry = {
            storageId: storage.id,
            path: joinPath(uiBase, name),
            name,
            type: isFolder ? "folder" : "file",
            sizeBytes: isFolder ? null : Number(info.size ?? 0),
            modifiedAt: info.mtime?.toISOString()
          };

          const matchesType = type === "all" || (type === "folders" && isFolder) || (type === "files" && !isFolder);
          if (name.toLowerCase().includes(needle) && matchesType) {
            results.push(entry);
          }

          if (isFolder) {
            await walk(child);
          }
        }
      };

      await walk(start);
      return results;
    });
  }

  async mkdir(storage: StorageConfig, path: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      await this.ensureDir(client, this.toSmbPath(storage, path));
    });
  }

  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      const copyRecursive = async (source: string, destination: string): Promise<void> => {
        const info = await this.stat(client, source);
        if (info.isDirectory()) {
          await this.ensureDir(client, destination);
          const names = await this.readdir(client, source);
          for (const name of names) {
            await copyRecursive(`${source}\\${name}`, `${destination}\\${name}`);
          }
          return;
        }

        const data = await this.readFile(client, source);
        const parent = destination.split("\\").slice(0, -1).join("\\");
        if (parent) {
          await this.ensureDir(client, parent);
        }
        await this.writeFile(client, destination, data);
      };

      await copyRecursive(this.toSmbPath(storage, sourcePath), this.toSmbPath(storage, destinationPath));
    });
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      const destination = this.toSmbPath(storage, destinationPath);
      const parent = destination.split("\\").slice(0, -1).join("\\");
      if (parent) {
        await this.ensureDir(client, parent);
      }
      await this.rename(client, this.toSmbPath(storage, sourcePath), destination);
    });
  }

  async remove(storage: StorageConfig, path: string): Promise<void> {
    await this.withClient(storage, async (client) => {
      const walk = async (target: string): Promise<void> => {
        const info = await this.stat(client, target);
        if (!info.isDirectory()) {
          await this.unlink(client, target);
          return;
        }

        const names = await this.readdir(client, target);
        for (const name of names) {
          await walk(`${target}\\${name}`);
        }
        await this.rmdir(client, target);
      };

      await walk(this.toSmbPath(storage, path));
    });
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    await this.withClient(storage, async (client) => {
      const smbDir = this.toSmbPath(storage, path);
      await this.ensureDir(client, smbDir);
      for (const file of files) {
        const target = smbDir ? `${smbDir}\\${file.filename}` : file.filename;
        await this.writeFile(client, target, file.data);
      }
    });
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    return this.withClient(storage, async (client) => {
      return this.readFile(client, this.toSmbPath(storage, path));
    });
  }
}
