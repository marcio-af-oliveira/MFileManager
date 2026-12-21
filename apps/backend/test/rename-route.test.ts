import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppContext } from "../src/app-context.js";
import type { PersistedState } from "../src/types.js";
import { DriverRegistry } from "../src/services/driver-registry.js";
import { FolderSizeCache } from "../src/services/folder-size-cache.js";
import { StorageService } from "../src/services/storage-service.js";
import { registerFsRoutes } from "../src/routes/fs.js";

const makeApp = async () => {
  const rootDir = await mkdtemp(join(tmpdir(), "mfm-rename-"));
  const state: PersistedState = { storages: [], tasks: [], folderSizeCache: {} };
  const storageService = new StorageService(state, new DriverRegistry());
  const storage = storageService.createStorage({
    id: "local-test",
    name: "Local Test",
    provider: "local",
    options: { rootPath: rootDir }
  });

  const ctx = {
    state,
    storageService,
    drivers: new DriverRegistry(),
    folderSizeCache: new FolderSizeCache(state),
    persist: async () => {}
  } as unknown as AppContext;

  const app = Fastify({ logger: false });
  registerFsRoutes(app, ctx);
  return { app, rootDir, storageId: storage.id, state, cleanup: () => rm(rootDir, { recursive: true, force: true }) };
};

test("rename renames a file and keeps its contents", async () => {
  const { app, rootDir, storageId, cleanup } = await makeApp();
  try {
    await writeFile(join(rootDir, "old.txt"), "hello");

    const response = await app.inject({
      method: "POST",
      url: "/api/fs/rename",
      payload: { storageId, path: "/old.txt", newName: "new.txt" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().ok, true);
    // Regression: root-level destinations must be single-slashed ("/new.txt", not "//new.txt").
    assert.equal(response.json().data.path, "/new.txt");
    assert.equal((await readFile(join(rootDir, "new.txt"), "utf8")), "hello");
    await assert.rejects(stat(join(rootDir, "old.txt")));
  } finally {
    await app.close();
    await cleanup();
  }
});

test("rename renames a folder inside a subdirectory", async () => {
  const { app, rootDir, storageId, cleanup } = await makeApp();
  try {
    await mkdir(join(rootDir, "docs", "keep"), { recursive: true });
    await writeFile(join(rootDir, "docs", "keep", "note.txt"), "x");

    const response = await app.inject({
      method: "POST",
      url: "/api/fs/rename",
      payload: { storageId, path: "/docs/keep", newName: "archive" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal((await readFile(join(rootDir, "docs", "archive", "note.txt"), "utf8")), "x");
    await assert.rejects(stat(join(rootDir, "docs", "keep")));
  } finally {
    await app.close();
    await cleanup();
  }
});

test("rename rejects missing, empty, dot and path-like names", async () => {
  const { app, rootDir, storageId, cleanup } = await makeApp();
  try {
    await writeFile(join(rootDir, "a.txt"), "x");

    for (const newName of [undefined, "", "  ", ".", "..", "sub/b.txt", "sub\\b.txt"]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/fs/rename",
        payload: { storageId, path: "/a.txt", newName }
      });
      assert.equal(response.statusCode, 400, `expected 400 for newName=${String(newName)}`);
      assert.equal(response.json().ok, false);
    }
  } finally {
    await app.close();
    await cleanup();
  }
});

test("rename rejects an existing destination name", async () => {
  const { app, rootDir, storageId, cleanup } = await makeApp();
  try {
    await writeFile(join(rootDir, "a.txt"), "x");
    await writeFile(join(rootDir, "b.txt"), "y");

    const response = await app.inject({
      method: "POST",
      url: "/api/fs/rename",
      payload: { storageId, path: "/a.txt", newName: "b.txt" }
    });

    assert.equal(response.statusCode, 409);
    assert.equal(response.json().ok, false);
    assert.equal((await readFile(join(rootDir, "b.txt"), "utf8")), "y");
  } finally {
    await app.close();
    await cleanup();
  }
});

test("rename with the same name is a no-op", async () => {
  const { app, rootDir, storageId, cleanup } = await makeApp();
  try {
    await writeFile(join(rootDir, "same.txt"), "x");

    const response = await app.inject({
      method: "POST",
      url: "/api/fs/rename",
      payload: { storageId, path: "/same.txt", newName: "same.txt" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().ok, true);
    assert.equal(response.json().data.path, "/same.txt");
    assert.ok((await stat(join(rootDir, "same.txt"))).isFile());
  } finally {
    await app.close();
    await cleanup();
  }
});

test("rename returns 404 when the source no longer exists", async () => {
  const { app, storageId, cleanup } = await makeApp();
  try {
    const response = await app.inject({
      method: "POST",
      url: "/api/fs/rename",
      payload: { storageId, path: "/gone.txt", newName: "here.txt" }
    });

    assert.equal(response.statusCode, 404);
    assert.equal(response.json().ok, false);
  } finally {
    await app.close();
    await cleanup();
  }
});

test("rename invalidates the folder size cache of the parent directory", async () => {
  const { app, rootDir, storageId, state, cleanup } = await makeApp();
  try {
    await writeFile(join(rootDir, "a.txt"), "x");
    const cache = new FolderSizeCache(state);
    cache.set(storageId, "/", 1234);
    assert.equal(cache.get(storageId, "/"), 1234);

    const response = await app.inject({
      method: "POST",
      url: "/api/fs/rename",
      payload: { storageId, path: "/a.txt", newName: "b.txt" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(cache.get(storageId, "/"), null, "parent folder size cache should be invalidated");
  } finally {
    await app.close();
    await cleanup();
  }
});