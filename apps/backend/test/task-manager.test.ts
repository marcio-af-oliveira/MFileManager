import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PersistedState } from "../src/types.js";
import { TaskManager } from "../src/services/task-manager.js";

const emptyState = (): PersistedState => ({ storages: [], tasks: [], folderSizeCache: {} });

const makeSource = async (): Promise<{ dir: string; file: string; cleanup: () => Promise<void> }> => {
  const dir = await mkdtemp(join(tmpdir(), "mfm-task-"));
  const file = join(dir, "source.txt");
  await writeFile(file, "hello");
  return { dir, file, cleanup: () => rm(dir, { recursive: true, force: true }) };
};

test("cancel of a queued task marks it cancelled and prevents it from starting", async () => {
  const manager = new TaskManager(emptyState());
  const source = await makeSource();
  try {
    const task = manager.createTask("copy", "copy queued", source.file, join(source.dir, "out.txt"));
    assert.equal(task.status, "queued");

    manager.cancel(task.id);
    assert.equal(task.status, "cancelled");

    await manager.runCopyTask(task, source.file, join(source.dir, "out.txt"));

    assert.equal(task.status, "cancelled");
    await assert.rejects(readFile(join(source.dir, "out.txt")));
  } finally {
    await source.cleanup();
  }
});

test("retry clears the cancelled flag so the task can run again", async () => {
  const manager = new TaskManager(emptyState());
  const source = await makeSource();
  const destination = join(source.dir, "out.txt");
  try {
    const task = manager.createTask("copy", "copy retry", source.file, destination);
    manager.cancel(task.id);
    assert.equal(task.status, "cancelled");

    const retried = manager.retry(task.id);
    assert.equal(retried?.status, "queued");

    await manager.runCopyTask(task, source.file, destination);

    assert.equal(task.status, "completed");
    assert.equal(await readFile(destination, "utf8"), "hello");
  } finally {
    await source.cleanup();
  }
});

test("cancel of a completed task is a no-op", () => {
  const manager = new TaskManager(emptyState());
  const task = manager.createTask("copy", "copy done");
  task.status = "completed";

  manager.cancel(task.id);

  assert.equal(task.status, "completed");
});

test("clearCompleted removes completed and cancelled tasks", () => {
  const manager = new TaskManager(emptyState());
  const done = manager.createTask("copy", "done");
  done.status = "completed";
  const cancelled = manager.createTask("copy", "cancelled");
  manager.cancel(cancelled.id);
  const running = manager.createTask("copy", "running");
  running.status = "running";

  manager.clearCompleted();

  assert.deepEqual(manager.getTasks().map((task) => task.id), [running.id]);
});

test("remove deletes a single task from the list", () => {
  const manager = new TaskManager(emptyState());
  const first = manager.createTask("copy", "first");
  const second = manager.createTask("copy", "second");

  const removed = manager.remove(first.id);

  assert.equal(removed?.id, first.id);
  assert.deepEqual(manager.getTasks().map((task) => task.id), [second.id]);
});

test("remove returns null for an unknown task", () => {
  const manager = new TaskManager(emptyState());
  assert.equal(manager.remove("nope"), null);
});

test("removed task is forgotten: retry returns null and clearCompleted keeps nothing", () => {
  const manager = new TaskManager(emptyState());
  const task = manager.createTask("copy", "task");
  manager.cancel(task.id);
  manager.remove(task.id);

  assert.equal(manager.retry(task.id), null);
  assert.deepEqual(manager.getTasks(), []);
});
