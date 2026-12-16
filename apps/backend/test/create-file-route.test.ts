import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppContext } from "../src/app-context.js";
import type { PersistedState } from "../src/types.js";
import { DriverRegistry } from "../src/services/driver-registry.js";
import { FolderSizeCache } from "../src/services/folder-size-cache.js";
import { StorageService } from "../src/services/storage-service.js";
import { registerFsRoutes } from "../src/routes/fs.js";

const makeApp = async () => {
  const rootDir = await mkdtemp(join(tmpdir(), "mfm-create-file-"));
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

test("create-file creates an empty file in the requested directory", async () => {
  const { app, rootDir, storageId, cleanup } = await makeApp();
  try {
    const response = await app.inject({
      method: "POST",
      url: "/api/fs/create-file",
      payload: { storageId, path: "/new-file.txt" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().ok, true);
    const created = await stat(join(rootDir, "new-file.txt"));
    assert.ok(created.isFile());
    assert.equal((await readFile(join(rootDir, "new-file.txt"))).length, 0);
  } finally {
    await app.close();
    await cleanup();
  }
});

test("create-file rejects empty, dot and path-like names", async () => {
  const { app, storageId, cleanup } = await makeApp();
  try {
    for (const path of ["/", "/.", "/.."]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/fs/create-file",
        payload: { storageId, path }
      });
      assert.equal(response.statusCode, 400, `expected 400 for ${path}`);
      assert.equal(response.json().ok, false);
    }
  } finally {
    await app.close();
    await cleanup();
  }
});

test("create-file invalidates the folder size cache of the parent directory", async () => {
  const { app, rootDir, storageId, state, cleanup } = await makeApp();
  try {
    const cache = new FolderSizeCache(state);
    cache.set(storageId, "/", 1234);
    assert.equal(cache.get(storageId, "/"), 1234);

    const response = await app.inject({
      method: "POST",
      url: "/api/fs/create-file",
      payload: { storageId, path: "/notes.md" }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(cache.get(storageId, "/"), null, "parent folder size cache should be invalidated");
  } finally {
    await app.close();
    await cleanup();
  }
});
