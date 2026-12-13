export type StorageProvider =
  | "local"
  | "s3"
  | "gdrive"
  | "onedrive"
  | "webdav"
  | "sftp"
  | "smb";

export type AccentColor =
  | "sky"
  | "emerald"
  | "amber"
  | "violet"
  | "rose"
  | "cyan"
  | "teal"
  | "indigo";

export interface ExternalMount {
  id: string;
  label: string;
  mountPath: string;
  totalBytes: number | null;
  usedBytes: number | null;
  freeBytes: number | null;
  usedPercent: number | null;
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

export interface StorageConfig {
  id: string;
  name: string;
  provider: StorageProvider;
  accentColor: AccentColor;
  online: boolean;
  rootPath: string;
  usage: StorageUsage;
  externalMounts: ExternalMount[];
  pinnedFolders: PinnedFolder[];
  options?: Record<string, unknown>;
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
  viewMode: "list" | "grid";
}

export type TaskType =
  | "copy"
  | "move"
  | "upload"
  | "download"
  | "zip"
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
