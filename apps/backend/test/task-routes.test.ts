import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import type { AppContext } from "../src/app-context.js";
import type { PersistedState } from "../src/types.js";
import { TaskManager } from "../src/services/task-manager.js";
import { FolderSizeCache } from "../src/services/folder-size-cache.js";
import { registerTaskRoutes } from "../src/routes/tasks.js";

const makeApp = () => {
  const state: PersistedState = { storages: [], tasks: [], folderSizeCache: {} };
  let persisted = 0;
  const ctx = {
    state,
    taskManager: new TaskManager(state),
    folderSizeCache: new FolderSizeCache(state),
    persist: async () => {
      persisted += 1;
    }
  } as unknown as AppContext;

  const app = Fastify({ logger: false });
  registerTaskRoutes(app, ctx);
  return { app, state, persistedCount: () => persisted };
};

test("DELETE /api/tasks/:taskId removes the task and persists", async () => {
  const { app, state, persistedCount } = makeApp();
  try {
    const task = createQueued(state);
    const response = await app.inject({ method: "DELETE", url: `/api/tasks/${task.id}` });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().ok, true);
    assert.deepEqual(state.tasks, []);
    assert.ok(persistedCount() > 0);
  } finally {
    await app.close();
  }
});

test("DELETE /api/tasks/:taskId returns 404 for an unknown task", async () => {
  const { app, state } = makeApp();
  try {
    createQueued(state);
    const response = await app.inject({ method: "DELETE", url: "/api/tasks/nope" });

    assert.equal(response.statusCode, 404);
    assert.equal(response.json().ok, false);
  } finally {
    await app.close();
  }
});

test("DELETE /api/tasks/completed clears completed and cancelled tasks but keeps the rest", async () => {
  const { app, state } = makeApp();
  try {
    const done = createQueued(state);
    done.status = "completed";
    const cancelled = createQueued(state);
    cancelled.status = "cancelled";
    const running = createQueued(state);
    running.status = "running";

    const response = await app.inject({ method: "DELETE", url: "/api/tasks/completed" });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(state.tasks.map((task) => task.id), [running.id]);
  } finally {
    await app.close();
  }
});

test("DELETE /api/tasks/completed still wins over the parametric task route", async () => {
  const { app, state } = makeApp();
  try {
    // A task with id "completed" must not make DELETE /api/tasks/completed delete it alone.
    const completed = createQueued(state);
    completed.status = "completed";

    const response = await app.inject({ method: "DELETE", url: "/api/tasks/completed" });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(state.tasks, []);
  } finally {
    await app.close();
  }
});

const createQueued = (state: PersistedState) => {
  const manager = new TaskManager(state);
  return manager.createTask("copy", "task");
};
