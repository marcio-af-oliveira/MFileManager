import { z } from "zod";

export type StorageProvider =
  | "local"
  | "agent"
  | "s3"
  | "webdav"
  | "ftp"
  | "filen"
  | "koofr"
  | "gdrive"
  | "onedrive"
  | "sftp"
  | "smb";

export type AccentColor = string;

export interface ExternalMount {
  id: string;
  label: string;
  mountPath: string;
  totalBytes: number | null;
  usedBytes: number | null;
  freeBytes: number | null;
  usedPercent: number | null;
  // True for the filesystem the storage root lives on. At most one entry per storage.
  isSystem: boolean;
  // True for a mount under the system drive (for example /boot or /home on its own partition).
  isSubMount: boolean;
}

export interface StorageUsage {
  totalBytes: number | null;
  usedBytes: number | null;
  freeBytes: number | null;
  usedPercent: number | null;
}

export interface PinnedFolder {
  id: string;
  storageId: string;
  path: string;
  label: string;
  createdAt: string;
}

export type StorageStatus = "unchecked" | "working" | "error" | "disabled";

export type StorageDetailsUsage =
  | { available: true; totalBytes: number; usedBytes: number; freeBytes: number; usedPercent: number }
  | { available: false; reason: string };

export interface StorageDetails {
  usage: StorageDetailsUsage;
}

export interface StorageConfig {
  id: string;
  name: string;
  provider: StorageProvider;
  accentColor: AccentColor;
  mountPath: string;
  order: number;
  remark?: string;
  disabled: boolean;
  online: boolean;
  status: StorageStatus;
  statusMessage: string | null;
  lastCheckedAt: string | null;
  rootPath: string;
  usage: StorageUsage;
  externalMounts: ExternalMount[];
  pinnedFolders: PinnedFolder[];
  options?: Record<string, unknown>;
  managedBy?: "config";
}

export type FsEntryType = "file" | "folder";

export interface FileSystemEntry {
  storageId: string;
  path: string;
  name: string;
  type: FsEntryType;
  sizeBytes: number | null;
  modifiedAt?: string;
}

export interface TabState {
  id: string;
  title?: string;
  pinned: boolean;
  storageId: string;
  currentPath: string;
  selectedPaths: string[];
  scrollTop: number;
  viewMode: ViewMode;
  iconSize?: number;
  sortKey?: SortKey;
  sortDir?: SortDir;
  groupBy?: GroupBy;
  hiddenColumns?: DetailsColumn[];
}

export type ViewMode = "details" | "list" | "small" | "medium" | "large" | "xlarge" | "tiles" | "content";

export type SortKey = "name" | "type" | "size" | "modified";
export type SortDir = "asc" | "desc";
export type GroupBy = "none" | "name" | "type" | "size" | "modified";
export type DetailsColumn = "type" | "size" | "modified" | "storage" | "path";

export type TaskType =
  | "copy"
  | "move"
  | "upload"
  | "download"
  | "zip"
  | "extract"
  | "offline-download"
  | "folder-size-scan"
  | "index";

export type TaskStatus =
  | "queued"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export interface TaskProgress {
  percent: number;
  bytesTransferred: number;
  totalBytes: number;
  itemsCompleted: number;
  totalItems: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  currentItem?: string;
}

export interface TaskItem {
  id: string;
  type: TaskType;
  title: string;
  status: TaskStatus;
  storageId?: string;
  sourcePath?: string;
  destinationPath?: string;
  progress: TaskProgress;
  createdAt: string;
  updatedAt: string;
  errorLog?: string;
}

export interface SearchResult {
  storageId: string;
  storageName: string;
  accentColor: AccentColor;
  entry: FileSystemEntry;
}

export type TasksEvent =
  | { type: "snapshot"; tasks: TaskItem[] }
  | { type: "task-created"; task: TaskItem }
  | { type: "task-updated"; task: TaskItem }
  | { type: "task-completed"; task: TaskItem }
  | { type: "task-removed"; taskId: string };

export interface ApiResponse<T> {
  ok: boolean;
  data: T;
  error?: string;
}

export interface AuthUser {
  username: string;
}

export interface AuthLoginBody {
  username: string;
  password: string;
}

export interface DriverCapabilities {
  canRead: boolean;
  canWrite: boolean;
  canCopyNative: boolean;
  canMoveNative: boolean;
  supportsRange: boolean;
  supportsThumbnail: boolean;
  supportsOfflineDownload: boolean;
  supportsUsage: boolean;
}

export type DriverFieldType = "text" | "password" | "number" | "boolean" | "select";

export interface DriverFieldOption {
  label: string;
  value: string;
}

export interface DriverConfigField {
  key: string;
  label: string;
  type: DriverFieldType;
  required: boolean;
  defaultValue?: string | number | boolean;
  placeholder?: string;
  helpText?: string;
  options?: DriverFieldOption[];
}

export interface DriverMetadata {
  provider: StorageProvider;
  displayName: string;
  description: string;
  icon: string;
  implemented: boolean;
  capabilities: DriverCapabilities;
  fields: DriverConfigField[];
}

export const authLoginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1)
});

export const storageProviderSchema = z.enum([
  "local",
  "agent",
  "s3",
  "webdav",
  "ftp",
  "filen",
  "koofr",
  "gdrive",
  "onedrive",
  "sftp",
  "smb"
]);

const legacyAccentSchema = z.enum([
  "sky",
  "emerald",
  "amber",
  "violet",
  "rose",
  "cyan",
  "teal",
  "indigo"
]);

export const accentColorSchema = z.union([
  legacyAccentSchema,
  z.string().regex(/^#[0-9a-fA-F]{6}$/)
]);
