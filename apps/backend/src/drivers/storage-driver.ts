import type { DriverFieldOption, ExternalMount, FileSystemEntry, StorageConfig, StorageDetails, StorageUsage } from "@mfm/shared";

export interface SearchOptions {
  query: string;
  path?: string;
  type?: "all" | "files" | "folders";
  limit?: number;
}

export interface ConnectionCheck {
  entryCount: number;
  // Choices for a driver's select field (for example Koofr mounts), when the service lists them.
  mountOptions?: DriverFieldOption[];
}

export interface StorageDriver {
  provider: StorageConfig["provider"];
  // Connects and lists the configured root. Throws DriverError on failure.
  init?(storage: StorageConfig): Promise<ConnectionCheck>;
  // Reports quota/capacity, or an `available: false` reason when the backend cannot provide it.
  getDetails?(storage: StorageConfig): Promise<StorageDetails>;
  list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]>;
  usage(storage: StorageConfig): Promise<StorageUsage>;
  mounts(storage: StorageConfig): Promise<ExternalMount[]>;
  folderSize(storage: StorageConfig, path: string): Promise<number>;
  search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]>;
  mkdir(storage: StorageConfig, path: string): Promise<void>;
  copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void>;
  move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void>;
  remove(storage: StorageConfig, path: string): Promise<void>;
  upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void>;
  download(storage: StorageConfig, path: string): Promise<Buffer>;
}

// Drivers that can compress sources into a zip and extract archives on the storage itself,
// so file data never transits the backend. Operations run as jobs whose byte progress the
// backend polls to feed the task view.
export interface ArchiveJobStatus {
  status: "running" | "completed" | "failed";
  processedBytes: number;
  totalBytes: number;
  error?: string;
}

export interface ArchiveJob {
  poll(): Promise<ArchiveJobStatus>;
}

export interface ArchiveCapableDriver {
  compress(storage: StorageConfig, sources: string[], destinationPath: string): Promise<ArchiveJob>;
  extract(storage: StorageConfig, archivePath: string, destinationPath: string): Promise<ArchiveJob>;
}

export const asArchiveCapable = (driver: StorageDriver): ArchiveCapableDriver | null => {
  const candidate = driver as unknown as Partial<ArchiveCapableDriver>;
  return typeof candidate.compress === "function" && typeof candidate.extract === "function"
    ? (driver as unknown as ArchiveCapableDriver)
    : null;
};
