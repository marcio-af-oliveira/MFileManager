import { nanoid } from "nanoid";
import type { AccentColor, PinnedFolder, StorageConfig, StorageStatus } from "@mfm/shared";
import type { PersistedState } from "../types.js";
import { toDriverError } from "../drivers/driver-error.js";
import { nowIso } from "../utils/format.js";
import { DriverRegistry } from "./driver-registry.js";

export class StorageService {
  constructor(private state: PersistedState, private readonly drivers: DriverRegistry) {}

  private sortByOrder(): void {
    this.state.storages.sort((a, b) => a.order - b.order);
  }

  private normalizeOrder(): void {
    this.sortByOrder();
    this.state.storages.forEach((storage, index) => {
      storage.order = index;
    });
  }

  private suggestAccentColor(): AccentColor {
    const palette: AccentColor[] = ["#38bdf8", "#10b981", "#f59e0b", "#8b5cf6", "#f43f5e", "#06b6d4", "#14b8a6", "#6366f1"];
    const used = new Set(this.state.storages.map((s) => s.accentColor));
    const free = palette.find((color) => !used.has(color));
    return free ?? palette[this.state.storages.length % palette.length];
  }

  getAll(): StorageConfig[] {
    this.sortByOrder();
    return this.state.storages;
  }

  setState(state: PersistedState): void {
    this.state = state;
  }

  setStatus(storage: StorageConfig, status: StorageStatus, statusMessage: string | null): void {
    storage.status = status;
    storage.statusMessage = statusMessage;
    storage.online = status === "working";
    storage.lastCheckedAt = nowIso();
  }

  async refreshMetrics(): Promise<StorageConfig[]> {
    await Promise.all(
      this.state.storages.map(async (storage) => {
        if (storage.disabled) {
          this.setStatus(storage, "disabled", null);
          return;
        }
        const driver = this.drivers.resolve(storage);
        try {
          // init() performs a real connection and root listing for drivers that implement it.
          if (driver.init) {
            await driver.init(storage);
          }
          storage.usage = await driver.usage(storage);
          storage.externalMounts = await driver.mounts(storage);
          this.setStatus(storage, "working", null);
        } catch (error) {
          this.setStatus(storage, "error", toDriverError(error).message);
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
      accentColor: (input.accentColor ?? this.suggestAccentColor()) as AccentColor,
      mountPath: input.mountPath ?? "/",
      order: input.order ?? this.state.storages.length,
      remark: input.remark,
      disabled: input.disabled ?? false,
      online: false,
      status: "unchecked",
      statusMessage: null,
      lastCheckedAt: null,
      rootPath: input.rootPath ?? "/",
      usage: { totalBytes: null, usedBytes: null, freeBytes: null, usedPercent: null },
      externalMounts: [],
      pinnedFolders: [],
      options: input.options ?? {},
      managedBy: input.managedBy
    };
    this.state.storages.push(storage);
    this.normalizeOrder();
    return storage;
  }

  updateStorage(storageId: string, patch: Partial<StorageConfig>): StorageConfig {
    const storage = this.state.storages.find((s) => s.id === storageId);
    if (!storage) {
      throw new Error("Storage not found");
    }
    Object.assign(storage, patch);
    this.normalizeOrder();
    return storage;
  }

  removeStorage(storageId: string): StorageConfig {
    const index = this.state.storages.findIndex((s) => s.id === storageId);
    if (index === -1) {
      throw new Error("Storage not found");
    }
    const [removed] = this.state.storages.splice(index, 1);
    this.normalizeOrder();
    return removed;
  }

  reorderStorages(ids: string[]): StorageConfig[] {
    if (ids.length !== this.state.storages.length) {
      throw new Error("ids must include all storages");
    }

    const storagesById = new Map(this.state.storages.map((storage) => [storage.id, storage]));
    const reordered: StorageConfig[] = [];

    for (const [index, id] of ids.entries()) {
      const storage = storagesById.get(id);
      if (!storage) {
        throw new Error(`Storage ${id} not found`);
      }
      // Assign the new order here; normalizeOrder sorts by the order field, so leaving the
      // stale values would silently undo the reorder.
      storage.order = index;
      reordered.push(storage);
      storagesById.delete(id);
    }

    if (storagesById.size > 0) {
      throw new Error("ids must include all storages without duplicates");
    }

    this.state.storages = reordered;
    this.normalizeOrder();
    return this.state.storages;
  }

  addPin(storageId: string, path: string, label?: string): PinnedFolder {
    const storage = this.mustFind(storageId);
    const existing = storage.pinnedFolders.find((pin) => pin.path === path);
    if (existing) {
      existing.label = label ?? existing.label;
      return existing;
    }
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
