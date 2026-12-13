import { JsonStore } from "./services/store.js";
import { DriverRegistry } from "./services/driver-registry.js";
import { StorageService } from "./services/storage-service.js";
import { FolderSizeCache } from "./services/folder-size-cache.js";
import { TaskManager } from "./services/task-manager.js";
import type { PersistedState } from "./types.js";

export class AppContext {
  state!: PersistedState;
  readonly store: JsonStore;
  readonly drivers: DriverRegistry;
  storageService!: StorageService;
  folderSizeCache!: FolderSizeCache;
  taskManager!: TaskManager;

  constructor(dataFilePath: string) {
    this.store = new JsonStore(dataFilePath);
    this.drivers = new DriverRegistry();
  }

  async init(): Promise<void> {
    this.state = await this.store.load();
    this.storageService = new StorageService(this.state, this.drivers);
    this.folderSizeCache = new FolderSizeCache(this.state);
    this.taskManager = new TaskManager(this.state);
    await this.storageService.refreshMetrics();
    await this.persist();
  }

  async persist(): Promise<void> {
    await this.store.save(this.state);
  }
}
