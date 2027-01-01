import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppContext } from "../src/app-context.js";
import type { PersistedState } from "../src/types.js";
import type { StorageConfig, TaskItem } from "@mfm/shared";
import type { StorageDriver } from "../src/drivers/storage-driver.js";
import { LocalStorageDriver } from "../src/drivers/local-storage-driver.js";
import { DriverRegistry } from "../src/services/driver-registry.js";
import { FolderSizeCache } from "../src/services/folder-size-cache.js";
import { StorageService } from "../src/services/storage-service.js";
import { TaskManager } from "../src/services/task-manager.js";
import { bulkTransfer } from "../src/services/bulk-transfer.js";
import { registerFsRoutes } from "../src/routes/fs.js";

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(() => true).catch(() => false);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- Route-level tests against two real local storages ----------

let app: FastifyInstance;
let rootA: string;
let rootB: string;
let state: PersistedState;
let storageA: StorageConfig;
let storageB: StorageConfig;

const waitForTask = async (taskId: string): Promise<TaskItem> => {
  for (let i = 0; i < 100; i += 1) {
    const task = state.tasks.find((item) => item.id === taskId);
    if (task && task.status !== "queued" && task.status !== "running") {
      return task;
    }
    await sleep(50);
  }
  throw new Error(`task ${taskId} did not finish`);
};

const postBulk = async (payload: Record<string, unknown>) => {
  const response = await app.inject({ method: "POST", url: "/api/fs/bulk", payload });
  return { status: response.statusCode, body: response.json() as { ok: boolean; data?: TaskItem; error?: string } };
};

before(async () => {
  rootA = await mkdtemp(join(tmpdir(), "mfm-bulk-a-"));
  rootB = await mkdtemp(join(tmpdir(), "mfm-bulk-b-"));
  await mkdir(join(rootA, "docs", "nested"), { recursive: true });
  await writeFile(join(rootA, "docs", "a.txt"), "alpha");
  await writeFile(join(rootA, "docs", "nested", "n.txt"), "nested");
  await writeFile(join(rootA, "one.txt"), "one");
  await writeFile(join(rootA, "two.txt"), "two");

  state = { storages: [], tasks: [], folderSizeCache: {} };
  const storageService = new StorageService(state, new DriverRegistry());
  storageA = storageService.createStorage({ id: "A", name: "A", provider: "local", options: { rootPath: rootA } });
  storageB = storageService.createStorage({ id: "B", name: "B", provider: "local", options: { rootPath: rootB } });

  const ctx = {
    state,
    storageService,
    drivers: new DriverRegistry(),
    folderSizeCache: new FolderSizeCache(state),
    taskManager: new TaskManager(state),
    persist: async () => {}
  } as unknown as AppContext;

  app = Fastify({ logger: false });
  registerFsRoutes(app, ctx);
});

after(async () => {
  await app.close();
  await rm(rootA, { recursive: true, force: true });
  await rm(rootB, { recursive: true, force: true });
});

test("bulk copy same-storage: file and folder complete with full progress", async () => {
  const result = await postBulk({
    mode: "copy",
    items: [
      { sourceStorageId: "A", sourcePath: "/one.txt" },
      { sourceStorageId: "A", sourcePath: "/docs" }
    ],
    destinationStorageId: "A",
    destinationPath: "/target"
  });
  assert.equal(result.status, 200);
  const task = await waitForTask(result.body.data!.id);
  assert.equal(task.status, "completed", task.errorLog);
  assert.equal(task.progress.percent, 100);
  assert.equal(await readFile(join(rootA, "target", "one.txt"), "utf8"), "one");
  assert.equal(await readFile(join(rootA, "target", "docs", "nested", "n.txt"), "utf8"), "nested");
});

test("bulk copy cross-storage: recursive folder relayed and verified", async () => {
  const result = await postBulk({
    mode: "copy",
    items: [{ sourceStorageId: "A", sourcePath: "/docs" }],
    destinationStorageId: "B",
    destinationPath: "/imported"
  });
  const task = await waitForTask(result.body.data!.id);
  assert.equal(task.status, "completed", task.errorLog);
  assert.equal(await readFile(join(rootB, "imported", "docs", "a.txt"), "utf8"), "alpha");
  assert.equal(await readFile(join(rootB, "imported", "docs", "nested", "n.txt"), "utf8"), "nested");
  // Copy keeps the source.
  assert.ok(await exists(join(rootA, "docs", "a.txt")));
});

test("bulk move cross-storage: sources removed only after verified writes", async () => {
  const result = await postBulk({
    mode: "move",
    items: [
      { sourceStorageId: "A", sourcePath: "/one.txt" },
      { sourceStorageId: "A", sourcePath: "/two.txt" }
    ],
    destinationStorageId: "B",
    destinationPath: "/moved"
  });
  const task = await waitForTask(result.body.data!.id);
  assert.equal(task.status, "completed", task.errorLog);
  assert.equal(await readFile(join(rootB, "moved", "one.txt"), "utf8"), "one");
  assert.equal(await readFile(join(rootB, "moved", "two.txt"), "utf8"), "two");
  assert.ok(!(await exists(join(rootA, "one.txt"))));
  assert.ok(!(await exists(join(rootA, "two.txt"))));
});

test("bulk move with a missing source item: partial failure logged, others succeed", async () => {
  const result = await postBulk({
    mode: "move",
    items: [
      { sourceStorageId: "A", sourcePath: "/does-not-exist.txt" },
      { sourceStorageId: "A", sourcePath: "/docs/a.txt" }
    ],
    destinationStorageId: "B",
    destinationPath: "/partial"
  });
  const task = await waitForTask(result.body.data!.id);
  assert.equal(task.status, "failed");
  assert.match(task.errorLog ?? "", /does-not-exist/);
  // The valid item still transferred; the missing item's source is untouched (it never existed).
  assert.equal(await readFile(join(rootB, "partial", "a.txt"), "utf8"), "alpha");
});

test("bulk move with a name conflict: item skipped and logged, source kept", async () => {
  await mkdir(join(rootA, "conflict-src"), { recursive: true });
  await writeFile(join(rootA, "conflict-src", "keep.txt"), "keep");
  await mkdir(join(rootB, "conflict"), { recursive: true });
  await writeFile(join(rootB, "conflict", "conflict-src"), "occupied");
  const result = await postBulk({
    mode: "move",
    items: [{ sourceStorageId: "A", sourcePath: "/conflict-src" }],
    destinationStorageId: "B",
    destinationPath: "/conflict"
  });
  const task = await waitForTask(result.body.data!.id);
  assert.equal(task.status, "failed");
  assert.match(task.errorLog ?? "", /already contains/);
  // Source kept because the item was skipped.
  assert.ok(await exists(join(rootA, "conflict-src", "keep.txt")));
  assert.equal(await readFile(join(rootB, "conflict", "conflict-src"), "utf8"), "occupied");
});

test("bulk route validates payload", async () => {
  assert.equal((await postBulk({ mode: "nope", items: [], destinationStorageId: "A", destinationPath: "/" })).status, 400);
  assert.equal((await postBulk({ mode: "copy", items: [], destinationStorageId: "A", destinationPath: "/" })).status, 400);
  assert.equal(
    (await postBulk({ mode: "copy", items: [{ sourceStorageId: "A", sourcePath: "/x" }], destinationStorageId: "ZZ", destinationPath: "/" })).status,
    404
  );
});

test("bulk route invalidates folder size caches on source and destination", async () => {
  // Seed cache entries through a fresh FolderSizeCache over the shared state.
  const cache = new FolderSizeCache(state);
  cache.set("A", "/", 100);
  cache.set("B", "/incoming", 200);

  const result = await postBulk({
    mode: "copy",
    items: [{ sourceStorageId: "A", sourcePath: "/docs/a.txt" }],
    destinationStorageId: "B",
    destinationPath: "/incoming"
  });
  await waitForTask(result.body.data!.id);
  await sleep(100); // invalidation runs after the task finishes

  assert.equal(cache.get("A", "/"), null, "source parent cache should be invalidated");
  assert.equal(cache.get("B", "/incoming"), null, "destination cache should be invalidated");
});

// ---------- Service-level tests: cancellation and move verification ----------

const makeService = async () => {
  const rootA2 = await mkdtemp(join(tmpdir(), "mfm-bulk-svc-a-"));
  const rootB2 = await mkdtemp(join(tmpdir(), "mfm-bulk-svc-b-"));
  await writeFile(join(rootA2, "f1.txt"), "first");
  await writeFile(join(rootA2, "f2.txt"), "second");
  await writeFile(join(rootA2, "f3.txt"), "third");

  const svcState: PersistedState = { storages: [], tasks: [], folderSizeCache: {} };
  const storageService = new StorageService(svcState, new DriverRegistry());
  const a = storageService.createStorage({ id: "A", name: "A", provider: "local", options: { rootPath: rootA2 } });
  const b = storageService.createStorage({ id: "B", name: "B", provider: "local", options: { rootPath: rootB2 } });
  const taskManager = new TaskManager(svcState);
  const local = new LocalStorageDriver();
  return { rootA2, rootB2, svcState, a, b, taskManager, local };
};

// Explicit delegation wrapper: class prototype methods do not survive object spread.
const wrapDriver = (base: StorageDriver, overrides: Partial<StorageDriver>): StorageDriver => ({
  provider: base.provider,
  list: (s, p) => base.list(s, p),
  usage: (s) => base.usage(s),
  mounts: (s) => base.mounts(s),
  folderSize: (s, p) => base.folderSize(s, p),
  search: (s, o) => base.search(s, o),
  mkdir: (s, p) => base.mkdir(s, p),
  copy: (s, from, to) => base.copy(s, from, to),
  move: (s, from, to) => base.move(s, from, to),
  remove: (s, p) => base.remove(s, p),
  upload: (s, p, files) => base.upload(s, p, files),
  download: (s, p) => base.download(s, p),
  ...overrides
});

test("cancelling a queued task prevents it from starting", async () => {
  const { rootA2, rootB2, a, b, taskManager, local } = await makeService();
  try {
    const task = taskManager.createTask("copy", "bulk queued");
    taskManager.cancel(task.id);

    await bulkTransfer(
      taskManager,
      task,
      [{ storage: a, driver: local, path: "/f1.txt" }],
      { storage: b, driver: local, path: "/" },
      "copy"
    );

    assert.equal(task.status, "cancelled");
    assert.ok(!(await exists(join(rootB2, "f1.txt"))), "nothing may be transferred");
  } finally {
    await rm(rootA2, { recursive: true, force: true });
    await rm(rootB2, { recursive: true, force: true });
  }
});

test("cancelling a running move stops between files and deletes no source", async () => {
  const { rootA2, rootB2, a, b, taskManager, local } = await makeService();
  try {
    const slowSource = wrapDriver(local, {
      download: async (storage, path) => {
        await sleep(150);
        return local.download(storage, path);
      }
    });
    const task = taskManager.createTask("move", "bulk running");

    const running = bulkTransfer(
      taskManager,
      task,
      [
        { storage: a, driver: slowSource, path: "/f1.txt" },
        { storage: a, driver: slowSource, path: "/f2.txt" },
        { storage: a, driver: slowSource, path: "/f3.txt" }
      ],
      { storage: b, driver: local, path: "/" },
      "move"
    );

    // Wait until the first file landed, then cancel mid-flight.
    for (let i = 0; i < 100 && task.progress.itemsCompleted < 1; i += 1) {
      await sleep(50);
    }
    assert.ok(task.progress.itemsCompleted >= 1, "expected at least one file transferred");
    taskManager.cancel(task.id);
    await running;

    assert.equal(task.status, "cancelled");
    // The move deletion phase is skipped on cancel: every source file is still there.
    assert.deepEqual((await readdir(rootA2)).sort(), ["f1.txt", "f2.txt", "f3.txt"]);
  } finally {
    await rm(rootA2, { recursive: true, force: true });
    await rm(rootB2, { recursive: true, force: true });
  }
});

test("move keeps the source when the destination write cannot be verified", async () => {
  const { rootA2, rootB2, a, b, taskManager, local } = await makeService();
  try {
    // A destination that silently truncates every upload.
    const truncating = wrapDriver(local, {
      upload: (storage, path, files) =>
        local.upload(storage, path, files.map((file) => ({ ...file, data: file.data.subarray(0, 1) })))
    });
    const task = taskManager.createTask("move", "bulk unverified");

    await bulkTransfer(
      taskManager,
      task,
      [{ storage: a, driver: local, path: "/f1.txt" }],
      { storage: b, driver: truncating, path: "/" },
      "move"
    );

    assert.equal(task.status, "failed");
    assert.match(task.errorLog ?? "", /could not be verified/);
    assert.ok(await exists(join(rootA2, "f1.txt")), "source must be kept when verification fails");
  } finally {
    await rm(rootA2, { recursive: true, force: true });
    await rm(rootB2, { recursive: true, force: true });
  }
});
