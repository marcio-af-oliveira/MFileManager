import type { ExternalMount, FileSystemEntry, StorageConfig, StorageUsage } from "@mfm/shared";

export interface SearchOptions {
  query: string;
  path?: string;
  type?: "all" | "files" | "folders";
  limit?: number;
}

export interface StorageDriver {
  provider: StorageConfig["provider"];
  list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]>;
  usage(storage: StorageConfig): Promise<StorageUsage>;
  mounts(storage: StorageConfig): Promise<ExternalMount[]>;
  folderSize(storage: StorageConfig, path: string): Promise<number>;
  search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]>;
  mkdir(storage: StorageConfig, path: string): Promise<void>;
  copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void>;
  move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void>;
  remove(storage: StorageConfig, path: string): Promise<void>;
}
