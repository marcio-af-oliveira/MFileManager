import type { ExternalMount, FileSystemEntry, StorageConfig, StorageUsage } from "@mfm/shared";
import type { SearchOptions, StorageDriver } from "./storage-driver.js";

const usageUnavailable: StorageUsage = {
  totalBytes: null,
  usedBytes: null,
  freeBytes: null,
  usedPercent: null
};

// Scaffold driver: API integration can be added incrementally without changing registry/routes.
export class FilenStorageDriver implements StorageDriver {
  readonly provider = "filen" as const;

  async list(_storage: StorageConfig, _path: string): Promise<FileSystemEntry[]> {
    return [];
  }

  async usage(_storage: StorageConfig): Promise<StorageUsage> {
    return usageUnavailable;
  }

  async mounts(_storage: StorageConfig): Promise<ExternalMount[]> {
    return [];
  }

  async folderSize(_storage: StorageConfig, _path: string): Promise<number> {
    return 0;
  }

  async search(_storage: StorageConfig, _options: SearchOptions): Promise<FileSystemEntry[]> {
    return [];
  }

  async mkdir(_storage: StorageConfig, _path: string): Promise<void> {
    throw new Error("Filen driver is scaffolded but not fully implemented yet");
  }

  async copy(_storage: StorageConfig, _sourcePath: string, _destinationPath: string): Promise<void> {
    throw new Error("Filen driver is scaffolded but not fully implemented yet");
  }

  async move(_storage: StorageConfig, _sourcePath: string, _destinationPath: string): Promise<void> {
    throw new Error("Filen driver is scaffolded but not fully implemented yet");
  }

  async remove(_storage: StorageConfig, _path: string): Promise<void> {
    throw new Error("Filen driver is scaffolded but not fully implemented yet");
  }
}
