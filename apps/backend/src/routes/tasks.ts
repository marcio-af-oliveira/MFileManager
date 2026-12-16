import type { FastifyInstance } from "fastify";
import type { AppContext } from "../app-context.js";

export const registerTaskRoutes = (app: FastifyInstance, ctx: AppContext): void => {
  app.get("/api/tasks", async () => ({ ok: true, data: ctx.taskManager.getTasks() }));

  app.get("/api/tasks/stream", async (_request, reply) => {
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive"
    });

    reply.raw.write(`data: ${JSON.stringify({ type: "snapshot", tasks: ctx.taskManager.getTasks() })}\n\n`);

    const unsubscribe = ctx.taskManager.onEvent((task, kind) => {
      const type = kind === "created" ? "task-created" : kind === "updated" ? "task-updated" : "task-removed";
      reply.raw.write(`data: ${JSON.stringify({ type, task })}\n\n`);
    });
    const unsubscribeSizes = ctx.folderSizeCache.onUpdate((update) => {
      reply.raw.write(`data: ${JSON.stringify({ type: "folder-size", ...update })}\n\n`);
    });

    reply.raw.on("close", () => {
      unsubscribe();
      unsubscribeSizes();
      reply.raw.end();
    });
  });

  app.post("/api/tasks/:taskId/cancel", async (request) => {
    const { taskId } = request.params as { taskId: string };
    ctx.taskManager.cancel(taskId);
    await ctx.persist();
    return { ok: true, data: true };
  });

  app.post("/api/tasks/:taskId/retry", async (request, reply) => {
    const { taskId } = request.params as { taskId: string };
    const task = ctx.taskManager.retry(taskId);
    if (!task) {
      return reply.status(404).send({ ok: false, error: "Task not found" });
    }
    await ctx.persist();
    return { ok: true, data: task };
  });

  app.delete("/api/tasks/:taskId", async (request, reply) => {
    const { taskId } = request.params as { taskId: string };
    const removed = ctx.taskManager.remove(taskId);
    if (!removed) {
      return reply.status(404).send({ ok: false, error: "Task not found" });
    }
    await ctx.persist();
    return { ok: true, data: true };
  });

  app.delete("/api/tasks/completed", async () => {
    ctx.taskManager.clearCompleted();
    await ctx.persist();
    return { ok: true, data: true };
  });
};
