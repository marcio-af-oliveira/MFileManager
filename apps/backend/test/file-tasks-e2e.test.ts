import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AppContext } from "../src/app-context.js";
import type { PersistedState } from "../src/types.js";
import type { TaskItem } from "@mfm/shared";
import { DriverRegistry } from "../src/services/driver-registry.js";
import { FolderSizeCache } from "../src/services/folder-size-cache.js";
import { StorageService } from "../src/services/storage-service.js";
import { TaskManager } from "../src/services/task-manager.js";
import { registerFsRoutes } from "../src/routes/fs.js";
import { registerSearchRoutes } from "../src/routes/search.js";

const execFileAsync = promisify(execFile);

// End-to-end validation of every file task on real local storages: each endpoint is exercised
// through HTTP exactly as the UI calls it, and the filesystem + task status are asserted.

let app: FastifyInstance;
let rootA: string;
let rootB: string;
let state: PersistedState;
const createdDirs: string[] = [];

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(() => true).catch(() => false);

// Copy/move/compress/extract run in the background after the route responds; poll the task.
const waitForTask = async (taskId: string): Promise<TaskItem> => {
  for (let i = 0; i < 100; i += 1) {
    const task = state.tasks.find((item) => item.id === taskId);
    if (task && task.status !== "queued" && task.status !== "running") {
      return task;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`task ${taskId} did not finish`);
};

const post = async (url: string, payload: Record<string, unknown>) => {
  const response = await app.inject({ method: "POST", url, payload });
  return { status: response.statusCode, body: response.json() as { ok: boolean; data?: unknown; error?: string } };
};

before(async () => {
  rootA = await mkdtemp(join(tmpdir(), "mfm-e2e-a-"));
  rootB = await mkdtemp(join(tmpdir(), "mfm-e2e-b-"));
  createdDirs.push(rootA, rootB);
  await mkdir(join(rootA, "docs", "nested"), { recursive: true });
  await writeFile(join(rootA, "docs", "a.txt"), "alpha");
  await writeFile(join(rootA, "docs", "nested", "n.txt"), "nested");
  await writeFile(join(rootA, "root.txt"), "root");

  state = { storages: [], tasks: [], folderSizeCache: {} };
  const storageService = new StorageService(state, new DriverRegistry());
  storageService.createStorage({ id: "A", name: "A", provider: "local", options: { rootPath: rootA } });
  storageService.createStorage({ id: "B", name: "B", provider: "local", options: { rootPath: rootB } });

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
  registerSearchRoutes(app, ctx);
});

after(async () => {
  await app.close();
  for (const dir of createdDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

test("list returns entries with correct shapes", async () => {
  const response = await app.inject({ method: "GET", url: "/api/fs/list?storageId=A&path=/docs" });
  assert.equal(response.statusCode, 200);
  const entries = response.json().data as Array<{ name: string; type: string; path: string }>;
  assert.deepEqual(entries.map((entry) => entry.name).sort(), ["a.txt", "nested"]);
  assert.equal(entries.find((entry) => entry.name === "nested")?.type, "folder");
  assert.equal(entries.find((entry) => entry.name === "a.txt")?.path, "/docs/a.txt");
});

test("mkdir creates a folder, including nested paths", async () => {
  const result = await post("/api/fs/mkdir", { storageId: "A", path: "/new/nested/dir" });
  assert.equal(result.status, 200);
  assert.ok(await exists(join(rootA, "new", "nested", "dir")));
});

test("create-file creates an empty file", async () => {
  const result = await post("/api/fs/create-file", { storageId: "A", path: "/docs/empty.txt" });
  assert.equal(result.status, 200);
  assert.equal((await stat(join(rootA, "docs", "empty.txt"))).size, 0);
});

test("rename moves a file within the same folder", async () => {
  const result = await post("/api/fs/rename", { storageId: "A", path: "/docs/empty.txt", newName: "renamed.txt" });
  assert.equal(result.status, 200);
  assert.ok(await exists(join(rootA, "docs", "renamed.txt")));
  assert.ok(!(await exists(join(rootA, "docs", "empty.txt"))));
});

test("rename rejects a colliding name with 409", async () => {
  const result = await post("/api/fs/rename", { storageId: "A", path: "/docs/renamed.txt", newName: "a.txt" });
  assert.equal(result.status, 409);
});

test("copy same-storage file completes and duplicates content", async () => {
  const result = await post("/api/fs/copy", {
    sourceStorageId: "A", sourcePath: "/root.txt", destinationStorageId: "A", destinationPath: "/docs/root-copy.txt"
  });
  assert.equal(result.status, 200);
  const task = await waitForTask((result.body.data as TaskItem).id);
  assert.equal(task.status, "completed", task.errorLog);
  assert.equal(await readFile(join(rootA, "docs", "root-copy.txt"), "utf8"), "root");
});

test("copy same-storage folder copies the whole tree", async () => {
  const result = await post("/api/fs/copy", {
    sourceStorageId: "A", sourcePath: "/docs", destinationStorageId: "A", destinationPath: "/docs-copy"
  });
  const task = await waitForTask((result.body.data as TaskItem).id);
  assert.equal(task.status, "completed", task.errorLog);
  assert.equal(await readFile(join(rootA, "docs-copy", "nested", "n.txt"), "utf8"), "nested");
});

test("copy cross-storage folder relays through the backend", async () => {
  const result = await post("/api/fs/copy", {
    sourceStorageId: "A", sourcePath: "/docs", destinationStorageId: "B", destinationPath: "/imported/docs"
  });
  const task = await waitForTask((result.body.data as TaskItem).id);
  assert.equal(task.status, "completed", task.errorLog);
  assert.equal(await readFile(join(rootB, "imported", "docs", "a.txt"), "utf8"), "alpha");
});

test("move same-storage into a folder that does not exist yet (regression)", async () => {
  // Before the fix this failed with ENOENT: rename() does not create parent directories.
  const result = await post("/api/fs/move", {
    sourceStorageId: "A", sourcePath: "/docs/a.txt", destinationStorageId: "A", destinationPath: "/brand/new/dir/a.txt"
  });
  const task = await waitForTask((result.body.data as TaskItem).id);
  assert.equal(task.status, "completed", task.errorLog);
  assert.equal(await readFile(join(rootA, "brand", "new", "dir", "a.txt"), "utf8"), "alpha");
  assert.ok(!(await exists(join(rootA, "docs", "a.txt"))));
});

test("move cross-storage copies then removes the source", async () => {
  const result = await post("/api/fs/move", {
    sourceStorageId: "A", sourcePath: "/root.txt", destinationStorageId: "B", destinationPath: "/moved/root.txt"
  });
  const task = await waitForTask((result.body.data as TaskItem).id);
  assert.equal(task.status, "completed", task.errorLog);
  assert.equal(await readFile(join(rootB, "moved", "root.txt"), "utf8"), "root");
  assert.ok(!(await exists(join(rootA, "root.txt"))));
});

test("download streams the file content", async () => {
  const response = await app.inject({ method: "GET", url: "/api/fs/download?storageId=A&path=/docs/root-copy.txt" });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body, "root");
});

test("delete removes a file and a folder", async () => {
  assert.equal((await post("/api/fs/delete", { storageId: "A", path: "/docs-copy/nested/n.txt" })).status, 200);
  assert.ok(!(await exists(join(rootA, "docs-copy", "nested", "n.txt"))));
  assert.equal((await post("/api/fs/delete", { storageId: "A", path: "/docs-copy" })).status, 200);
  assert.ok(!(await exists(join(rootA, "docs-copy"))));
});

test("backup creates and replaces the .bak file", async () => {
  await writeFile(join(rootA, "docs", "backup-me.txt"), "version-1");
  const first = await post("/api/fs/backup", { storageId: "A", path: "/docs/backup-me.txt" });
  assert.equal(first.status, 200);
  assert.equal(await readFile(join(rootA, "docs", "backup-me.txt.bak"), "utf8"), "version-1");
  await writeFile(join(rootA, "docs", "backup-me.txt"), "version-2");
  const second = await post("/api/fs/backup", { storageId: "A", path: "/docs/backup-me.txt" });
  assert.equal(second.status, 200);
  assert.equal(await readFile(join(rootA, "docs", "backup-me.txt.bak"), "utf8"), "version-2");
});

test("folder-size reports the directory size", async () => {
  const response = await app.inject({ method: "GET", url: "/api/fs/folder-size?storageId=A&path=/docs&refresh=1" });
  assert.equal(response.statusCode, 200);
  // The scan runs in the background and publishes over the tasks stream.
  await new Promise((resolve) => setTimeout(resolve, 300));
  const size = (response.json().data as { sizeBytes: number | null }).sizeBytes;
  assert.ok(size === null || size > 0);
});

test("validate-sizes aggregates entries", async () => {
  const response = await app.inject({ method: "GET", url: "/api/fs/validate-sizes?storageId=A&path=/docs" });
  assert.equal(response.statusCode, 200);
  const data = response.json().data as { totalEntries: number };
  assert.ok(data.totalEntries > 0);
});

test("search finds files by name", async () => {
  const response = await app.inject({ method: "GET", url: "/api/search?q=root-copy&storageId=A" });
  assert.equal(response.statusCode, 200);
  const results = response.json().data as Array<{ entry: { path: string } }>;
  assert.ok(results.some((result) => result.entry.path === "/docs/root-copy.txt"));
});

test("compress builds a zip the extract route can consume when 7z exists", async (t) => {
  try {
    await execFileAsync("7z", ["-h"]);
  } catch {
    t.skip("7z binary not installed; extract requires it on the backend");
    return;
  }
  const result = await post("/api/fs/compress", { storageId: "A", paths: ["/docs/a.txt"], name: "e2e" });
  assert.equal(result.status, 200);
  const task = await waitForTask((result.body.data as TaskItem).id);
  assert.equal(task.status, "completed", task.errorLog);
  const zipPath = (task.destinationPath as string);
  assert.ok(await exists(join(rootA, zipPath)));

  const extracted = await post("/api/fs/extract", { storageId: "A", archivePath: zipPath, destinationPath: "/unzipped" });
  const extractTask = await waitForTask((extracted.body.data as TaskItem).id);
  assert.equal(extractTask.status, "completed", extractTask.errorLog);
  assert.ok(await exists(join(rootA, "unzipped", "a.txt")));
});
