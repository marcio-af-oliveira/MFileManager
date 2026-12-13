import { nanoid } from "nanoid";
import type { AccentColor, PinnedFolder, StorageConfig } from "@mfm/shared";
import type { PersistedState } from "../types.js";
import { nowIso } from "../utils/format.js";
import { DriverRegistry } from "./driver-registry.js";

export class StorageService {
  constructor(private state: PersistedState, private readonly drivers: DriverRegistry) {}

  getAll(): StorageConfig[] {
    return this.state.storages;
  }

  setState(state: PersistedState): void {
    this.state = state;
  }

  async refreshMetrics(): Promise<StorageConfig[]> {
    await Promise.all(
      this.state.storages.map(async (storage) => {
        const driver = this.drivers.resolve(storage);
        try {
          storage.usage = await driver.usage(storage);
          storage.externalMounts = await driver.mounts(storage);
          storage.online = true;
        } catch {
          storage.online = false;
        }
      })
    );
    return this.state.storages;
  }

  createStorage(input: Partial<StorageConfig>): StorageConfig {
    const storage: StorageConfig = {
      id: input.id ?? nanoid(),
      name: input.name ?? "New Storage",
      provider: input.provider ?? "local",
      accentColor: (input.accentColor ?? "sky") as AccentColor,
      online: true,
      rootPath: input.rootPath ?? "/",
      usage: { totalBytes: null, usedBytes: null, freeBytes: null, usedPercent: null },
      externalMounts: [],
      pinnedFolders: [],
      options: input.options ?? {}
    };
    this.state.storages.push(storage);
    return storage;
  }

  updateStorage(storageId: string, patch: Partial<StorageConfig>): StorageConfig {
    const storage = this.state.storages.find((s) => s.id === storageId);
    if (!storage) {
      throw new Error("Storage not found");
    }
    Object.assign(storage, patch);
    return storage;
  }

  addPin(storageId: string, path: string, label?: string): PinnedFolder {
    const storage = this.mustFind(storageId);
    const pin: PinnedFolder = {
      id: nanoid(),
      storageId,
      path,
      label: label ?? path,
      createdAt: nowIso()
    };
    storage.pinnedFolders.push(pin);
    return pin;
  }

  removePin(storageId: string, pinId: string): void {
    const storage = this.mustFind(storageId);
    storage.pinnedFolders = storage.pinnedFolders.filter((pin) => pin.id !== pinId);
  }

  mustFind(storageId: string): StorageConfig {
    const storage = this.state.storages.find((s) => s.id === storageId);
    if (!storage) {
      throw new Error(`Storage ${storageId} not found`);
    }
    return storage;
  }
}
