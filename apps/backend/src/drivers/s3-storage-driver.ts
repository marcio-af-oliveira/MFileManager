import type { ExternalMount, FileSystemEntry, StorageConfig, StorageUsage } from "@mfm/shared";
import type { SearchOptions, StorageDriver } from "./storage-driver.js";

const unavailableUsage: StorageUsage = {
  totalBytes: null,
  usedBytes: null,
  freeBytes: null,
  usedPercent: null
};

export class S3StorageDriver implements StorageDriver {
  provider = "s3" as const;

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    void storage;
    void path;
    return [];
  }

  async usage(_storage: StorageConfig): Promise<StorageUsage> {
    return unavailableUsage;
  }

  async mounts(_storage: StorageConfig): Promise<ExternalMount[]> {
    return [];
  }

  async folderSize(_storage: StorageConfig, _path: string): Promise<number> {
    return 0;
  }

  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    void storage;
    void options;
    return [];
  }

  async mkdir(_storage: StorageConfig, _path: string): Promise<void> {}

  async copy(_storage: StorageConfig, _sourcePath: string, _destinationPath: string): Promise<void> {}

  async move(_storage: StorageConfig, _sourcePath: string, _destinationPath: string): Promise<void> {}

  async remove(_storage: StorageConfig, _path: string): Promise<void> {}
}
