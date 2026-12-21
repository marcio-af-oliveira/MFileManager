import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppContext } from "../src/app-context.js";
import type { PersistedState } from "../src/types.js";
import { DriverRegistry } from "../src/services/driver-registry.js";
import { FolderSizeCache } from "../src/services/folder-size-cache.js";
import { StorageService } from "../src/services/storage-service.js";
import { registerFsRoutes } from "../src/routes/fs.js";

const makeApp = async () => {
  const rootDir = await mkdtemp(join(tmpdir(), "mfm-backup-"));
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

test("backup duplicates a file with a .bak suffix and keeps the original", async () => {
  const { app, rootDir, storageId, cleanup } = await makeApp();
  try {
    await writeFile(join(rootDir, "test1.json"), "{\"a\":1}");

    const response = await app.inject({
      method: "POST",
      url: "/api/fs/backup",
      payload: { storageId, path: "/test1.json" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().ok, true);
    assert.equal(response.json().data.path, "/test1.json.bak");
    assert.equal((await readFile(join(rootDir, "test1.json.bak"), "utf8")), "{\"a\":1}");
    assert.equal((await readFile(join(rootDir, "test1.json"), "utf8")), "{\"a\":1}");
  } finally {
    await app.close();
    await cleanup();
  }
});

test("backup replaces an existing .bak with the current contents", async () => {
  const { app, rootDir, storageId, cleanup } = await makeApp();
  try {
    await writeFile(join(rootDir, "a.txt"), "new");
    await writeFile(join(rootDir, "a.txt.bak"), "old");

    const response = await app.inject({
      method: "POST",
      url: "/api/fs/backup",
      payload: { storageId, path: "/a.txt" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal((await readFile(join(rootDir, "a.txt.bak"), "utf8")), "new");
  } finally {
    await app.close();
    await cleanup();
  }
});

test("backup works inside a subdirectory", async () => {
  const { app, rootDir, storageId, cleanup } = await makeApp();
  try {
    await mkdir(join(rootDir, "docs"), { recursive: true });
    await writeFile(join(rootDir, "docs", "notes.md"), "x");

    const response = await app.inject({
      method: "POST",
      url: "/api/fs/backup",
      payload: { storageId, path: "/docs/notes.md" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().data.path, "/docs/notes.md.bak");
    assert.equal((await readFile(join(rootDir, "docs", "notes.md.bak"), "utf8")), "x");
  } finally {
    await app.close();
    await cleanup();
  }
});

test("backup rejects missing params and folders", async () => {
  const { app, rootDir, storageId, cleanup } = await makeApp();
  try {
    await mkdir(join(rootDir, "folder"), { recursive: true });

    for (const payload of [
      { storageId },
      { path: "/a.txt" },
      { storageId, path: "/folder" }
    ]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/fs/backup",
        payload
      });
      assert.equal(response.statusCode, 400, `expected 400 for ${JSON.stringify(payload)}`);
      assert.equal(response.json().ok, false);
    }
  } finally {
    await app.close();
    await cleanup();
  }
});

test("backup returns 404 when the source no longer exists", async () => {
  const { app, storageId, cleanup } = await makeApp();
  try {
    const response = await app.inject({
      method: "POST",
      url: "/api/fs/backup",
      payload: { storageId, path: "/gone.txt" }
    });

    assert.equal(response.statusCode, 404);
    assert.equal(response.json().ok, false);
  } finally {
    await app.close();
    await cleanup();
  }
});

test("backup invalidates the folder size cache of the parent directory", async () => {
  const { app, rootDir, storageId, state, cleanup } = await makeApp();
  try {
    await writeFile(join(rootDir, "a.txt"), "x");
    const cache = new FolderSizeCache(state);
    cache.set(storageId, "/", 1234);
    assert.equal(cache.get(storageId, "/"), 1234);

    const response = await app.inject({
      method: "POST",
      url: "/api/fs/backup",
      payload: { storageId, path: "/a.txt" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(cache.get(storageId, "/"), null, "parent folder size cache should be invalidated");
  } finally {
    await app.close();
    await cleanup();
  }
});