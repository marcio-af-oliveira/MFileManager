import { JsonStore } from "./services/store.js";
import { DriverRegistry } from "./services/driver-registry.js";
import { StorageService } from "./services/storage-service.js";
import { FolderSizeCache } from "./services/folder-size-cache.js";
import { TaskManager } from "./services/task-manager.js";
import { DbService } from "./services/database.js";
import { AuthService } from "./services/auth-service.js";
import type { PersistedState } from "./types.js";
import { getSessionTtlMs } from "./utils/session-ttl.js";
import { applyStorageConfigFile } from "./services/storage-config-file.js";

export class AppContext {
  state!: PersistedState;
  readonly store: JsonStore;
  private readonly storagesConfigPath: string;
  readonly drivers: DriverRegistry;
  readonly db: DbService;
  storageService!: StorageService;
  folderSizeCache!: FolderSizeCache;
  taskManager!: TaskManager;
  authService!: AuthService;

  constructor(dataFilePath: string, dbFilePath: string, dataDir: string, storagesConfigPath: string) {
    this.store = new JsonStore(dataFilePath);
    this.storagesConfigPath = storagesConfigPath;
    this.drivers = new DriverRegistry();
    this.db = new DbService(dbFilePath);
    this.authService = new AuthService(this.db, {
      dataDir,
      sessionTtlMs: getSessionTtlMs()
    });
  }

  async init(): Promise<void> {
    this.authService.bootstrapAdminFromEnv();
    this.authService.cleanupExpiredSessions();
    this.state = await this.store.load();
    this.storageService = new StorageService(this.state, this.drivers);
    this.folderSizeCache = new FolderSizeCache(this.state);
    this.taskManager = new TaskManager(this.state);
    await applyStorageConfigFile(this.storagesConfigPath, this.storageService);
    await this.storageService.refreshMetrics();
    await this.persist();
  }

  async persist(): Promise<void> {
    await this.store.save(this.state);
  }
}
