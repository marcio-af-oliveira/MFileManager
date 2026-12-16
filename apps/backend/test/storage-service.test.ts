import { test } from "node:test";
import assert from "node:assert/strict";
import type { PersistedState } from "../src/types.js";
import { DriverRegistry } from "../src/services/driver-registry.js";
import { StorageService } from "../src/services/storage-service.js";

const emptyState = (): PersistedState => ({ storages: [], tasks: [], folderSizeCache: {} });

const makeService = () => {
  const state = emptyState();
  const service = new StorageService(state, new DriverRegistry());
  const a = service.createStorage({ id: "a", name: "A", provider: "local" });
  const b = service.createStorage({ id: "b", name: "B", provider: "local" });
  const c = service.createStorage({ id: "c", name: "C", provider: "local" });
  return { state, service, a, b, c };
};

test("reorder moves a storage to a new position and getAll reflects it", () => {
  const { service, a, b, c } = makeService();

  const reordered = service.reorderStorages([c.id, a.id, b.id]);

  assert.deepEqual(reordered.map((storage) => storage.id), [c.id, a.id, b.id]);
  assert.deepEqual(service.getAll().map((storage) => storage.id), [c.id, a.id, b.id]);
});

test("reorder normalizes order values to 0..n-1", () => {
  const { state, service, a, b, c } = makeService();

  service.reorderStorages([b.id, c.id, a.id]);

  assert.deepEqual(state.storages.map((storage) => storage.order), [0, 1, 2]);
  assert.equal(state.storages[0].id, b.id);
});

test("reorder rejects missing, duplicate and unknown ids", () => {
  const { service, a, b, c } = makeService();

  assert.throws(() => service.reorderStorages([a.id, b.id]), /all storages/);
  // Duplicates fail on the second occurrence, which is no longer in the id map.
  assert.throws(() => service.reorderStorages([a.id, a.id, b.id]), /without duplicates|not found/);
  assert.throws(() => service.reorderStorages(["nope", b.id, c.id]), /not found/);
});

test("reorder persists across a service re-attach (same state)", () => {
  const { state, service, a, b, c } = makeService();

  service.reorderStorages([c.id, b.id, a.id]);

  const reattached = new StorageService(state, new DriverRegistry());
  assert.deepEqual(reattached.getAll().map((storage) => storage.id), [c.id, b.id, a.id]);
});
