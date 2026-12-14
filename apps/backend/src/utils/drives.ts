import { posix } from "node:path";
import type { ExternalMount } from "@mfm/shared";

// One mount or drive as reported by the OS or an agent, before deduplication.
export interface DriveCandidate {
  mountPath: string;
  // Filesystem identity: two paths with the same identity are the same filesystem (bind mounts, `/` vs `//`).
  identity: string;
  label: string;
  totalBytes: number | null;
  usedBytes: number | null;
  freeBytes: number | null;
}

export interface ProcMountEntry {
  source: string;
  mountPath: string;
  fsType: string;
}

export interface DriveListInput {
  system: DriveCandidate | null;
  candidates: DriveCandidate[];
  // Mounts under these paths are external drives. Everything else under the system drive is a sub-mount.
  externalRoots: string[];
}

// Filesystem types that hold user data. Anything else (proc, sysfs, cgroup, overlay, squashfs, fuse.*, ...) is pseudo.
const REAL_FS_TYPES = new Set([
  "ext2", "ext3", "ext4", "xfs", "btrfs", "zfs", "f2fs", "reiserfs", "jfs", "ntfs", "ntfs3", "fuseblk",
  "exfat", "vfat", "msdos", "hfsplus", "udf", "iso9660", "nfs", "nfs4", "cifs", "smb3", "apfs", "tmpfs"
]);

// Kernel and device trees never hold storage. /run/media is where desktops mount removable drives.
const NON_STORAGE_TREES = ["/proc", "/sys", "/dev", "/run"];
const REMOVABLE_MEDIA_TREE = "/run/media";

export const DEFAULT_EXTERNAL_ROOTS = ["/mnt", "/media", "/run/media", "/Volumes"];

export const normalizeMountPath = (path: string): string => {
  const trimmed = path.trim().replace(/\/{2,}/g, "/");
  const withoutTrailing = trimmed.length > 1 ? trimmed.replace(/\/+$/, "") : trimmed;
  return withoutTrailing || "/";
};

// True when path is base itself or lives under it, on a path-segment boundary ("/mnt" does not match "/mntx").
export const isWithinMount = (path: string, base: string): boolean => {
  const normalizedBase = normalizeMountPath(base);
  const normalizedPath = normalizeMountPath(path);
  if (normalizedBase === "/") {
    return normalizedPath.startsWith("/");
  }
  return normalizedPath === normalizedBase || normalizedPath.startsWith(`${normalizedBase}/`);
};

// /proc/mounts escapes space, tab, newline and backslash as octal sequences such as \040.
export const unescapeMountField = (value: string): string =>
  value.replace(/\\([0-7]{3})/g, (_match, octal: string) => String.fromCharCode(parseInt(octal, 8)));

export const parseProcMounts = (text: string): ProcMountEntry[] =>
  text
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields.length >= 3)
    .map((fields) => ({
      source: unescapeMountField(fields[0]),
      mountPath: normalizeMountPath(unescapeMountField(fields[1])),
      fsType: fields[2]
    }));

export const isStorageMountCandidate = (entry: ProcMountEntry): boolean => {
  if (!REAL_FS_TYPES.has(entry.fsType)) {
    return false;
  }
  const inNonStorageTree = NON_STORAGE_TREES.some((tree) => isWithinMount(entry.mountPath, tree));
  return !inNonStorageTree || isWithinMount(entry.mountPath, REMOVABLE_MEDIA_TREE);
};

// The system drive is the mount with the longest path that contains the storage root.
export const pickSystemMount = (rootPath: string, entries: ProcMountEntry[]): ProcMountEntry | null => {
  const containing = entries.filter((entry) => isWithinMount(rootPath, entry.mountPath));
  containing.sort((a, b) => b.mountPath.length - a.mountPath.length);
  return containing[0] ?? null;
};

export const usagePercent = (totalBytes: number | null, usedBytes: number | null): number | null =>
  totalBytes !== null && usedBytes !== null && totalBytes > 0 ? (usedBytes / totalBytes) * 100 : null;

const toDrive = (candidate: DriveCandidate, flags: { isSystem: boolean; isSubMount: boolean }): ExternalMount => ({
  id: candidate.mountPath,
  label: candidate.label,
  mountPath: candidate.mountPath,
  totalBytes: candidate.totalBytes,
  usedBytes: candidate.usedBytes,
  freeBytes: candidate.freeBytes,
  usedPercent: usagePercent(candidate.totalBytes, candidate.usedBytes),
  isSystem: flags.isSystem,
  isSubMount: flags.isSubMount
});

// Builds the drive list for one storage. One entry per filesystem, the system drive first.
// Duplicates merge into the entry they match first: the system drive, then the shortest mount path.
export const buildDriveList = ({ system, candidates, externalRoots }: DriveListInput): ExternalMount[] => {
  const seen = new Set<string>();
  const drives: ExternalMount[] = [];

  if (system) {
    const systemDrive: DriveCandidate = { ...system, mountPath: normalizeMountPath(system.mountPath) };
    seen.add(systemDrive.identity);
    drives.push(toDrive(systemDrive, { isSystem: true, isSubMount: false }));
  }

  const roots = externalRoots.map(normalizeMountPath);
  const ordered = [...candidates].sort(
    (a, b) =>
      normalizeMountPath(a.mountPath).length - normalizeMountPath(b.mountPath).length ||
      normalizeMountPath(a.mountPath).localeCompare(normalizeMountPath(b.mountPath))
  );

  for (const candidate of ordered) {
    if (seen.has(candidate.identity)) {
      continue;
    }
    const mountPath = normalizeMountPath(candidate.mountPath);
    const normalized: DriveCandidate = { ...candidate, mountPath };
    if (roots.some((root) => isWithinMount(mountPath, root))) {
      seen.add(candidate.identity);
      drives.push(toDrive(normalized, { isSystem: false, isSubMount: false }));
    } else if (system && isWithinMount(mountPath, system.mountPath)) {
      seen.add(candidate.identity);
      drives.push(toDrive(normalized, { isSystem: false, isSubMount: true }));
    }
  }

  return drives;
};

export const basenameLabel = (mountPath: string): string => posix.basename(mountPath) || mountPath;
