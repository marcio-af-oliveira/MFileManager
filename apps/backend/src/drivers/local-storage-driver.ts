import {
  constants,
  cp,
  mkdir,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
  readFile,
  stat,
  statfs
} from "node:fs/promises";
import type { Dirent } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import type { ExternalMount, FileSystemEntry, StorageConfig, StorageUsage } from "@mfm/shared";
import { ensureUnderRoot } from "../utils/pathing.js";
import {
  basenameLabel,
  buildDriveList,
  DEFAULT_EXTERNAL_ROOTS,
  isStorageMountCandidate,
  normalizeMountPath,
  parseProcMounts,
  pickSystemMount,
  type DriveCandidate,
  type ProcMountEntry
} from "../utils/drives.js";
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

// Stats a mount point. The device ID identifies the filesystem, so bind mounts of the same filesystem match.
const describeMount = async (path: string, mountPath: string, label: string): Promise<DriveCandidate | null> => {
  try {
    const [st, fs] = await Promise.all([stat(path), statfs(path)]);
    if (!st.isDirectory()) {
      return null;
    }
    const total = fs.blocks * fs.bsize;
    const free = fs.bfree * fs.bsize;
    const used = Math.max(total - free, 0);
    return {
      mountPath,
      identity: `dev:${st.dev}`,
      label,
      totalBytes: total,
      usedBytes: used,
      freeBytes: free
    };
  } catch {
    return null;
  }
};

// The OS volume label (udev /dev/disk/by-label), or null when the device has none.
const volumeLabelFor = async (source: string): Promise<string | null> => {
  if (!source.startsWith("/dev/")) {
    return null;
  }
  const labelDir = "/dev/disk/by-label";
  try {
    const device = await realpath(source);
    for (const name of await readdir(labelDir)) {
      if ((await realpath(join(labelDir, name))) === device) {
        return name.replace(/\\x([0-9a-fA-F]{2})/g, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      }
    }
  } catch {
    return null;
  }
  return null;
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
    const root = normalizeMountPath(this.getRoot(storage));
    const externalRoots = Array.isArray(storage.options?.mountRoots)
      ? (storage.options?.mountRoots as string[])
      : DEFAULT_EXTERNAL_ROOTS;

    let entries: ProcMountEntry[] = [];
    try {
      entries = parseProcMounts(await readFile("/proc/mounts", "utf8"));
    } catch {
      entries = [];
    }

    const systemEntry = pickSystemMount(root, entries);
    const systemLabel = (systemEntry && (await volumeLabelFor(systemEntry.source))) || "System";
    const system = await describeMount(root, systemEntry?.mountPath ?? root, systemLabel);

    const candidates: DriveCandidate[] = [];
    for (const entry of entries.filter(isStorageMountCandidate).slice(0, 80)) {
      const candidate = await describeMount(entry.mountPath, entry.mountPath, basenameLabel(entry.mountPath));
      if (candidate) {
        candidates.push(candidate);
      }
    }

    return buildDriveList({ system, candidates, externalRoots });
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

    // On a system disk these trees are pseudo filesystems or huge caches; walking them is slow
    // and their contents are noise for a file search. Top-level names are only pruned at the
    // storage root; the deep names (build and package-manager trees) are pruned at any depth.
    const isSystemDisk =
      storage.rootPath === "/" || storage.externalMounts.some((mount) => mount.isSystem);
    const skipAtRoot = isSystemDisk
      ? new Set(["proc", "sys", "dev", "run", "tmp", "snap", "lost+found", "var"])
      : null;
    const skipAnywhere = isSystemDisk
      ? new Set(["node_modules", ".git", "__pycache__", ".venv", "venv", ".cache", ".npm"])
      : null;

    // Iterative walk so unreadable directories are skipped instead of failing the search.
    const stack: string[] = [from];
    while (stack.length > 0 && results.length < limit) {
      const target = stack.pop()!;
      let dirents: Dirent[];
      try {
        dirents = await readdir(target, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of dirents) {
        if (results.length >= limit) {
          break;
        }
        const isFolder = entry.isDirectory();
        const lowerName = entry.name.toLowerCase();
        if (isFolder) {
          const pruned =
            (skipAnywhere !== null && skipAnywhere.has(lowerName)) ||
            (skipAtRoot !== null && target === from && skipAtRoot.has(lowerName));
          if (pruned) {
            continue;
          }
        }
        const matchesType =
          type === "all" || (type === "folders" && isFolder) || (type === "files" && !isFolder);
        if (!lowerName.includes(needle) || !matchesType) {
          if (isFolder) {
            stack.push(join(target, entry.name));
          }
          continue;
        }
        const full = join(target, entry.name);
        let sizeBytes: number | null = null;
        let modifiedAt: string | undefined;
        try {
          const st = await stat(full);
          sizeBytes = isFolder ? null : st.size;
          modifiedAt = st.mtime.toISOString();
        } catch {
          // The entry vanished or is unreadable; still report it by name.
        }
        results.push({
          storageId: storage.id,
          path: relPath(root, full),
          name: entry.name,
          type: isFolder ? "folder" : "file",
          sizeBytes,
          modifiedAt
        });
        if (isFolder) {
          stack.push(full);
        }
      }
    }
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
    // rename() does not create parent directories; copy() does, so moves into a folder that
    // does not exist yet would fail with ENOENT.
    await mkdir(dirname(dest), { recursive: true });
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
