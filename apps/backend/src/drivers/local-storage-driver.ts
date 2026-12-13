import {
  constants,
  cp,
  mkdir,
  readdir,
  rename,
  rm,
  writeFile,
  readFile,
  stat,
  statfs
} from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import type { ExternalMount, FileSystemEntry, StorageConfig, StorageUsage } from "@mfm/shared";
import { ensureUnderRoot } from "../utils/pathing.js";
import type { SearchOptions, StorageDriver } from "./storage-driver.js";

const fromStats = (total: number, free: number): StorageUsage => {
  const used = Math.max(total - free, 0);
  return {
    totalBytes: total,
    usedBytes: used,
    freeBytes: free,
    usedPercent: total > 0 ? (used / total) * 100 : null
  };
};

const relPath = (root: string, fullPath: string): string => {
  const rel = relative(root, fullPath);
  return rel ? `/${rel}` : "/";
};

export class LocalStorageDriver implements StorageDriver {
  provider = "local" as const;

  private getRoot(storage: StorageConfig): string {
    return String(storage.options?.rootPath ?? "/");
  }

  resolvePath(storage: StorageConfig, path: string): string {
    const root = this.getRoot(storage);
    return ensureUnderRoot(root, path);
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    const root = this.getRoot(storage);
    const directory = this.resolvePath(storage, path);
    const entries = await readdir(directory, { withFileTypes: true });

    return Promise.all(
      entries.map(async (entry) => {
        const full = join(directory, entry.name);
        const st = await stat(full);
        return {
          storageId: storage.id,
          path: relPath(root, full),
          name: entry.name,
          type: entry.isDirectory() ? "folder" : "file",
          sizeBytes: entry.isDirectory() ? null : st.size,
          modifiedAt: st.mtime.toISOString()
        };
      })
    );
  }

  async usage(storage: StorageConfig): Promise<StorageUsage> {
    const root = this.getRoot(storage);
    const fs = await statfs(root);
    const total = fs.blocks * fs.bsize;
    const free = fs.bfree * fs.bsize;
    return fromStats(total, free);
  }

  async mounts(storage: StorageConfig): Promise<ExternalMount[]> {
    const configuredRoots = Array.isArray(storage.options?.mountRoots)
      ? (storage.options?.mountRoots as string[])
      : ["/mnt", "/media", "/volumes"];

    const mountsText = await (await import("node:fs/promises")).readFile("/proc/mounts", "utf8");
    const mountPaths = mountsText
      .split("\n")
      .map((line) => line.trim().split(" ")[1])
      .filter((p): p is string => Boolean(p));

    const filtered = mountPaths.filter((mountPath) =>
      configuredRoots.some((root) => mountPath.startsWith(root))
    );

    const unique = [...new Set(filtered)].slice(0, 40);

    const results: ExternalMount[] = [];
    for (const mountPath of unique) {
      try {
        await stat(mountPath);
        const fs = await statfs(mountPath);
        const total = fs.blocks * fs.bsize;
        const free = fs.bfree * fs.bsize;
        const used = Math.max(total - free, 0);
        results.push({
          id: mountPath,
          label: basename(mountPath) || mountPath,
          mountPath,
          totalBytes: total,
          usedBytes: used,
          freeBytes: free,
          usedPercent: total > 0 ? (used / total) * 100 : null
        });
      } catch {
        continue;
      }
    }

    return results;
  }

  async folderSize(storage: StorageConfig, path: string): Promise<number> {
    const start = this.resolvePath(storage, path);

    const walk = async (target: string): Promise<number> => {
      const st = await stat(target);
      if (!st.isDirectory()) {
        return st.size;
      }
      const children = await readdir(target, { withFileTypes: true });
      let total = 0;
      for (const child of children) {
        const full = join(target, child.name);
        total += await walk(full);
      }
      return total;
    };

    return walk(start);
  }

  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    const root = this.getRoot(storage);
    const from = this.resolvePath(storage, options.path ?? "/");
    const needle = options.query.toLowerCase();
    const type = options.type ?? "all";
    const limit = options.limit ?? 100;
    const results: FileSystemEntry[] = [];

    const walk = async (target: string): Promise<void> => {
      if (results.length >= limit) {
        return;
      }
      const entries = await readdir(target, { withFileTypes: true });
      for (const entry of entries) {
        if (results.length >= limit) {
          return;
        }
        const full = join(target, entry.name);
        const isFolder = entry.isDirectory();
        const matchesType =
          type === "all" || (type === "folders" && isFolder) || (type === "files" && !isFolder);

        if (entry.name.toLowerCase().includes(needle) && matchesType) {
          const st = await stat(full);
          results.push({
            storageId: storage.id,
            path: relPath(root, full),
            name: entry.name,
            type: isFolder ? "folder" : "file",
            sizeBytes: isFolder ? null : st.size,
            modifiedAt: st.mtime.toISOString()
          });
        }

        if (isFolder) {
          await walk(full);
        }
      }
    };

    await walk(from);
    return results;
  }

  async mkdir(storage: StorageConfig, path: string): Promise<void> {
    const target = this.resolvePath(storage, path);
    await mkdir(target, { recursive: true });
  }

  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const source = this.resolvePath(storage, sourcePath);
    const dest = this.resolvePath(storage, destinationPath);
    await cp(source, dest, { recursive: true, force: true, errorOnExist: false, mode: constants.COPYFILE_FICLONE });
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const source = this.resolvePath(storage, sourcePath);
    const dest = this.resolvePath(storage, destinationPath);
    await rename(source, dest);
  }

  async remove(storage: StorageConfig, path: string): Promise<void> {
    const target = this.resolvePath(storage, path);
    await rm(target, { recursive: true, force: true });
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    const targetDir = this.resolvePath(storage, path);
    await mkdir(targetDir, { recursive: true });
    for (const file of files) {
      await writeFile(join(targetDir, file.filename), file.data);
    }
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    const target = this.resolvePath(storage, path);
    return readFile(target);
  }
}
