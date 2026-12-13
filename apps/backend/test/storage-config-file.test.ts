import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PersistedState } from "../src/types.js";
import { DriverRegistry } from "../src/services/driver-registry.js";
import { StorageService } from "../src/services/storage-service.js";
import { applyStorageConfigFile, parseStorageConfigFile } from "../src/services/storage-config-file.js";

const emptyState = (): PersistedState => ({ storages: [], tasks: [], folderSizeCache: {} });

test("parses a valid config and resolves ${NAME} option references", () => {
  process.env.MFM_TEST_PASSWORD = "s3cret";
  try {
    const entries = parseStorageConfigFile(
      JSON.stringify({
        storages: [
          {
            id: "dav-1",
            name: "DAV",
            provider: "webdav",
            options: { baseUrl: "https://dav.example.test", username: "me", password: "${MFM_TEST_PASSWORD}" }
          }
        ]
      })
    );
    assert.equal(entries.length, 1);
    assert.equal(entries[0].options?.password, "s3cret");
  } finally {
    delete process.env.MFM_TEST_PASSWORD;
  }
});

test("fails when a referenced environment variable is missing", () => {
  assert.throws(
    () =>
      parseStorageConfigFile(
        JSON.stringify({
          storages: [
            {
              id: "dav-2",
              name: "DAV",
              provider: "webdav",
              options: { baseUrl: "https://dav.example.test", username: "me", password: "${MFM_TEST_MISSING}" }
            }
          ]
        })
      ),
    /MFM_TEST_MISSING, which is not set/
  );
});

test("rejects unknown fields, bad ids, duplicate ids and incomplete options", () => {
  assert.throws(() => parseStorageConfigFile(JSON.stringify({ storage: [] })), /Invalid storages config file/);
  assert.throws(
    () => parseStorageConfigFile(JSON.stringify({ storages: [{ id: "a b", name: "x", provider: "local" }] })),
    /Invalid storages config file/
  );
  assert.throws(
    () =>
      parseStorageConfigFile(
        JSON.stringify({
          storages: [
            { id: "dup", name: "a", provider: "local", options: { rootPath: "/tmp" } },
            { id: "dup", name: "b", provider: "local", options: { rootPath: "/tmp" } }
          ]
        })
      ),
    /Duplicate storage id "dup"/
  );
  assert.throws(
    () =>
      parseStorageConfigFile(JSON.stringify({ storages: [{ id: "dav", name: "x", provider: "webdav", options: {} }] })),
    /Storage "dav": WebDAV requires/
  );
});

test("applies the file to state: creates, updates, and removes only config-managed storages", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mfm-config-"));
  const filePath = join(dir, "storages.json");
  const state = emptyState();
  const service = new StorageService(state, new DriverRegistry());
  const userStorage = service.createStorage({ name: "Manual", provider: "local", options: { rootPath: "/tmp" } });

  await writeFile(
    filePath,
    JSON.stringify({
      storages: [
        { id: "docs", name: "Docs", provider: "local", accentColor: "#10b981", rootPath: "/", options: { rootPath: "/tmp" } },
        { id: "gone", name: "Gone", provider: "local", options: { rootPath: "/tmp" } }
      ]
    })
  );
  await applyStorageConfigFile(filePath, service);

  const docs = state.storages.find((storage) => storage.id === "docs");
  assert.ok(docs);
  assert.equal(docs.managedBy, "config");
  assert.equal(docs.name, "Docs");
  assert.ok(state.storages.some((storage) => storage.id === "gone"));
  assert.ok(state.storages.some((storage) => storage.id === userStorage.id));

  await writeFile(
    filePath,
    JSON.stringify({ storages: [{ id: "docs", name: "Documents", provider: "local", options: { rootPath: "/var" } }] })
  );
  await applyStorageConfigFile(filePath, service);

  assert.equal(state.storages.find((storage) => storage.id === "docs")?.name, "Documents");
  assert.equal(state.storages.some((storage) => storage.id === "gone"), false);
  assert.ok(state.storages.some((storage) => storage.id === userStorage.id));
  assert.equal(userStorage.managedBy, undefined);
});

test("a missing config file leaves state unchanged", async () => {
  const state = emptyState();
  const service = new StorageService(state, new DriverRegistry());
  await applyStorageConfigFile(join(tmpdir(), "mfm-does-not-exist", "storages.json"), service);
  assert.equal(state.storages.length, 0);
});
