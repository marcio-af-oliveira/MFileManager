import type { ExternalMount, FileSystemEntry, StorageConfig, StorageUsage } from "@mfm/shared";
import type { SearchOptions, StorageDriver } from "./storage-driver.js";

const usageUnavailable: StorageUsage = {
  totalBytes: null,
  usedBytes: null,
  freeBytes: null,
  usedPercent: null
};

export class RemoteStubDriver implements StorageDriver {
  constructor(public readonly provider: StorageConfig["provider"]) {}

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

  async mkdir(_storage: StorageConfig, _path: string): Promise<void> {}

  async copy(_storage: StorageConfig, _sourcePath: string, _destinationPath: string): Promise<void> {}

  async move(_storage: StorageConfig, _sourcePath: string, _destinationPath: string): Promise<void> {}

  async remove(_storage: StorageConfig, _path: string): Promise<void> {}
}