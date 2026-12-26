import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FileSystemEntry, StorageConfig, TaskItem } from "@mfm/shared";
import type { AppContext } from "../src/app-context.js";
import type { PersistedState } from "../src/types.js";
import { DriverError } from "../src/drivers/driver-error.js";
import { LocalStorageDriver } from "../src/drivers/local-storage-driver.js";
import type { StorageDriver } from "../src/drivers/storage-driver.js";
import { DriverRegistry } from "../src/services/driver-registry.js";
import { FolderSizeCache } from "../src/services/folder-size-cache.js";
import { StorageService } from "../src/services/storage-service.js";
import { TaskManager } from "../src/services/task-manager.js";
import { copyBetweenStorages } from "../src/services/cross-storage-transfer.js";
import { registerFsRoutes } from "../src/routes/fs.js";

const remoteStorageConfig = (id: string): StorageConfig => ({
  id,
  name: id,
  provider: "webdav",
  accentColor: "#38bdf8",
  mountPath: "/",
  order: 0,
  disabled: false,
  online: true,
  status: "working",
  statusMessage: null,
  lastCheckedAt: null,
  rootPath: "/",
  usage: { totalBytes: null, usedBytes: null, freeBytes: null, usedPercent: null },
  externalMounts: [],
  options: {}
});

const makeLocalStorage = async (id: string): Promise<{ storage: StorageConfig; rootDir: string; cleanup: () => Promise<void> }> => {
  const rootDir = await mkdtemp(join(tmpdir(), "mfm-xfer-local-"));
  const state: PersistedState = { storages: [], tasks: [], folderSizeCache: {} };
  const storageService = new StorageService(state, new DriverRegistry());
  const storage = storageService.createStorage({ id, name: id, provider: "local", options: { rootPath: rootDir } });
  return { storage, rootDir, cleanup: () => rm(rootDir, { recursive: true, force: true }) };
};

const makeTaskManager = (): TaskManager => {
  const state: PersistedState = { storages: [], tasks: [], folderSizeCache: {} };
  return new TaskManager(state);
};

test("copyBetweenStorages transfers a single file to the remote storage", async () => {
  const local = await makeLocalStorage("local-src");
  await writeFile(join(local.rootDir, "hello.txt"), "server copy");
  const remote = makeFakeRemote();
  const taskManager = makeTaskManager();
  const task = taskManager.createTask("copy", "copy", "/hello.txt", "/incoming");
  try {
    await copyBetweenStorages(
      taskManager,
      task,
      { storage: local.storage, driver: new LocalStorageDriver(), path: "/hello.txt" },
      { storage: remoteStorageConfig("remote"), driver: remote.driver, path: "/incoming" }
    );
    assert.equal(task.status, "completed");
    assert.equal(task.progress.itemsCompleted, 1);
    assert.equal(task.progress.bytesTransferred, Buffer.byteLength("server copy"));
    assert.equal(task.progress.percent, 100);
    assert.equal(remote.read("/incoming/hello.txt")?.toString(), "server copy");
  } finally {
    await local.cleanup();
  }
});

test("copyBetweenStorages copies a folder tree including empty folders", async () => {
  const local = await makeLocalStorage("local-tree");
  await mkdir(join(local.rootDir, "docs", "sub"), { recursive: true });
  await mkdir(join(local.rootDir, "docs", "empty"));
  await writeFile(join(local.rootDir, "docs", "a.txt"), "a");
  await writeFile(join(local.rootDir, "docs", "sub", "b.txt"), "bb");
  const remote = makeFakeRemote();
  const taskManager = makeTaskManager();
  const task = taskManager.createTask("copy", "copy", "/docs", "/backup/docs");
  try {
    await copyBetweenStorages(
      taskManager,
      task,
      { storage: local.storage, driver: new LocalStorageDriver(), path: "/docs" },
      { storage: remoteStorageConfig("remote"), driver: remote.driver, path: "/backup/docs" }
    );
    assert.equal(task.status, "completed");
    assert.equal(task.progress.totalItems, 2);
    assert.equal(remote.read("/backup/docs/a.txt")?.toString(), "a");
    assert.equal(remote.read("/backup/docs/sub/b.txt")?.toString(), "bb");
    assert.ok(remote.hasDir("/backup/docs/empty"), "empty folder should be preserved");
  } finally {
    await local.cleanup();
  }
});

test("copyBetweenStorages does not start a cancelled task", async () => {
  const local = await makeLocalStorage("local-cancel");
  await writeFile(join(local.rootDir, "hello.txt"), "data");
  const remote = makeFakeRemote();
  const taskManager = makeTaskManager();
  const task = taskManager.createTask("copy", "copy", "/hello.txt", "/incoming");
  try {
    taskManager.cancel(task.id);
    await copyBetweenStorages(
      taskManager,
      task,
      { storage: local.storage, driver: new LocalStorageDriver(), path: "/hello.txt" },
      { storage: remoteStorageConfig("remote"), driver: remote.driver, path: "/incoming" }
    );
    assert.equal(task.status, "cancelled");
    assert.equal(remote.files.size, 0, "nothing should be transferred");
  } finally {
    await local.cleanup();
  }
});

test("copyBetweenStorages fails the task when the source is missing", async () => {
  const local = await makeLocalStorage("local-missing");
  const remote = makeFakeRemote();
  const taskManager = makeTaskManager();
  const task = taskManager.createTask("copy", "copy", "/nope.txt", "/incoming");
  try {
    await assert.rejects(() =>
      copyBetweenStorages(
        taskManager,
        task,
        { storage: local.storage, driver: new LocalStorageDriver(), path: "/nope.txt" },
        { storage: remoteStorageConfig("remote"), driver: remote.driver, path: "/incoming" }
      )
    );
    assert.equal(task.status, "failed");
    assert.ok(task.errorLog, "the task should carry an error log");
  } finally {
    await local.cleanup();
  }
});

test("copyBetweenStorages fails the task when the destination rejects the upload", async () => {
  const local = await makeLocalStorage("local-denied");
  await writeFile(join(local.rootDir, "hello.txt"), "data");
  const remote = makeFakeRemote();
  remote.state.failUploads = true;
  const taskManager = makeTaskManager();
  const task = taskManager.createTask("copy", "copy", "/hello.txt", "/incoming");
  try {
    await assert.rejects(() =>
      copyBetweenStorages(
        taskManager,
        task,
        { storage: local.storage, driver: new LocalStorageDriver(), path: "/hello.txt" },
        { storage: remoteStorageConfig("remote"), driver: remote.driver, path: "/incoming" }
      )
    );
    assert.equal(task.status, "failed");
    assert.match(task.errorLog ?? "", /rejected the upload/);
  } finally {
    await local.cleanup();
  }
});

interface FakeRemote {
  driver: StorageDriver;
  files: Map<string, Buffer>;
  read(path: string): Buffer | undefined;
  write(path: string, data: Buffer): void;
  hasDir(path: string): boolean;
  state: { failUploads: boolean };
}

// In-memory remote storage: list/upload/download/mkdir/remove over a dirs+files map.
const makeFakeRemote = (): FakeRemote => {
  const dirs = new Set<string>(["/"]);
  const files = new Map<string, Buffer>();
  const state = { failUploads: false };

  const normalize = (path: string): string => path.replace(/\/+$/, "") || "/";
  const ensureDirs = (dir: string): void => {
    let current = "";
    for (const segment of dir.split("/").filter(Boolean)) {
      current += `/${segment}`;
      dirs.add(current);
    }
  };

  const driver: StorageDriver = {
    provider: "webdav",
    async list(storage, path) {
      const dir = normalize(path);
      if (!dirs.has(dir)) {
        throw new DriverError("PATH_NOT_FOUND", `Remote folder not found: ${dir}`);
      }
      const prefix = dir === "/" ? "/" : `${dir}/`;
      const byName = new Map<string, FileSystemEntry>();
      for (const candidate of dirs) {
        if (candidate === dir || !candidate.startsWith(prefix)) {
          continue;
        }
        const rest = candidate.slice(prefix.length);
        if (rest.includes("/")) {
          continue;
        }
        byName.set(rest, { storageId: storage.id, path: `${prefix}${rest}`, name: rest, type: "folder", sizeBytes: null });
      }
      for (const [filePath, data] of files) {
        if (!filePath.startsWith(prefix)) {
          continue;
        }
        const rest = filePath.slice(prefix.length);
        if (rest.includes("/")) {
          continue;
        }
        byName.set(rest, { storageId: storage.id, path: filePath, name: rest, type: "file", sizeBytes: data.length });
      }
      return [...byName.values()];
    },
    async usage() {
      return { totalBytes: null, usedBytes: null, freeBytes: null, usedPercent: null };
    },
    async mounts() {
      return [];
    },
    async folderSize(_storage, path) {
      const dir = normalize(path);
      const prefix = dir === "/" ? "/" : `${dir}/`;
      let total = 0;
      for (const [filePath, data] of files) {
        if (filePath.startsWith(prefix)) {
          total += data.length;
        }
      }
      return total;
    },
    async search() {
      return [];
    },
    async mkdir(_storage, path) {
      ensureDirs(normalize(path));
    },
    async copy() {
      throw new DriverError("UNKNOWN", "Server-side copy is unavailable on the fake remote");
    },
    async move() {
      throw new DriverError("UNKNOWN", "Server-side move is unavailable on the fake remote");
    },
    async remove(_storage, path) {
      const target = normalize(path);
      for (const key of [...files.keys()]) {
        if (key === target || key.startsWith(`${target}/`)) {
          files.delete(key);
        }
      }
      for (const dir of [...dirs]) {
        if (dir === target || dir.startsWith(`${target}/`)) {
          dirs.delete(dir);
        }
      }
    },
    async upload(_storage, path, uploadFiles) {
      if (state.failUploads) {
        throw new DriverError("PERMISSION_DENIED", "Remote storage rejected the upload");
      }
      const dir = normalize(path);
      ensureDirs(dir);
      for (const file of uploadFiles) {
        files.set(join(dir, file.filename), Buffer.from(file.data));
      }
    },
    async download(_storage, path) {
      const data = files.get(normalize(path));
      if (!data) {
        throw new DriverError("PATH_NOT_FOUND", `Remote file not found: ${path}`);
      }
      return data;
    }
  };

  return {
    driver,
    files,
    read: (path) => files.get(normalize(path)),
    write: (path, data) => {
      const normalized = normalize(path);
      ensureDirs(normalized.slice(0, normalized.lastIndexOf("/")) || "/");
      files.set(normalized, data);
    },
    hasDir: (path) => dirs.has(normalize(path)),
    state
  };
};

const makeRouteApp = async () => {
  const rootDir = await mkdtemp(join(tmpdir(), "mfm-xfer-route-"));
  const state: PersistedState = { storages: [], tasks: [], folderSizeCache: {} };
  const registry = new DriverRegistry();
  const storageService = new StorageService(state, registry);
  const localStorage = storageService.createStorage({ id: "local", name: "Local", provider: "local", options: { rootPath: rootDir } });
  storageService.createStorage({ id: "remote", name: "Remote", provider: "webdav", options: { baseUrl: "http://remote.invalid" } });
  const remote = makeFakeRemote();
  const drivers = {
    resolve: (storage: StorageConfig) => (storage.id === "remote" ? remote.driver : registry.resolve(storage)),
    getLocalDriver: () => registry.getLocalDriver()
  } as unknown as DriverRegistry;
  const taskManager = new TaskManager(state);
  const ctx = {
    state,
    storageService,
    drivers,
    folderSizeCache: new FolderSizeCache(state),
    taskManager,
    persist: async () => {}
  } as unknown as AppContext;
  const app = Fastify({ logger: false });
  registerFsRoutes(app, ctx);
  return {
    app,
    rootDir,
    localId: localStorage.id,
    remote,
    taskManager,
    cleanup: () => rm(rootDir, { recursive: true, force: true })
  };
};

const waitForTask = async (taskManager: TaskManager, taskId: string): Promise<TaskItem> => {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const task = taskManager.getTasks().find((item) => item.id === taskId);
    if (task && task.status !== "queued" && task.status !== "running") {
      return task;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Task did not finish in time");
};

test("POST /api/fs/copy copies a file from local storage to a remote storage", async () => {
  const env = await makeRouteApp();
  try {
    await writeFile(join(env.rootDir, "cross.txt"), "cross-server");
    const response = await env.app.inject({
      method: "POST",
      url: "/api/fs/copy",
      payload: {
        sourceStorageId: env.localId,
        sourcePath: "/cross.txt",
        destinationStorageId: "remote",
        destinationPath: "/copies"
      }
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.ok, true);
    const task = await waitForTask(env.taskManager, body.data.id);
    assert.equal(task.status, "completed", task.errorLog ?? "");
    assert.equal(env.remote.read("/copies/cross.txt")?.toString(), "cross-server");
  } finally {
    await env.app.close();
    await env.cleanup();
  }
});

test("POST /api/fs/copy copies a file from a remote storage to local storage", async () => {
  const env = await makeRouteApp();
  try {
    env.remote.write("/seed.txt", Buffer.from("from remote"));
    const response = await env.app.inject({
      method: "POST",
      url: "/api/fs/copy",
      payload: {
        sourceStorageId: "remote",
        sourcePath: "/seed.txt",
        destinationStorageId: env.localId,
        destinationPath: "/incoming"
      }
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.ok, true);
    const task = await waitForTask(env.taskManager, body.data.id);
    assert.equal(task.status, "completed", task.errorLog ?? "");
    assert.equal((await readFile(join(env.rootDir, "incoming", "seed.txt"))).toString(), "from remote");
  } finally {
    await env.app.close();
    await env.cleanup();
  }
});

test("POST /api/fs/move removes the source after a cross-storage move", async () => {
  const env = await makeRouteApp();
  try {
    await writeFile(join(env.rootDir, "cross-move.txt"), "moving");
    const response = await env.app.inject({
      method: "POST",
      url: "/api/fs/move",
      payload: {
        sourceStorageId: env.localId,
        sourcePath: "/cross-move.txt",
        destinationStorageId: "remote",
        destinationPath: "/moved"
      }
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.ok, true);
    const task = await waitForTask(env.taskManager, body.data.id);
    assert.equal(task.status, "completed", task.errorLog ?? "");
    assert.equal(env.remote.read("/moved/cross-move.txt")?.toString(), "moving");
    await assert.rejects(() => stat(join(env.rootDir, "cross-move.txt")));
  } finally {
    await env.app.close();
    await env.cleanup();
  }
});