import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import type { FastifyInstance } from "fastify";
import archiver from "archiver";
import type { StorageConfig } from "@mfm/shared";
import type { AppContext } from "../app-context.js";
import { LocalStorageDriver } from "../drivers/local-storage-driver.js";

const mustLocalDriver = (ctx: AppContext, storageId: string): { storage: StorageConfig; driver: LocalStorageDriver } => {
  const storage = ctx.storageService.mustFind(storageId);
  if (storage.provider !== "local") {
    throw new Error("Operation currently implemented for local driver only");
  }
  return { storage, driver: ctx.drivers.getLocalDriver() };
};

export const registerFsRoutes = (app: FastifyInstance, ctx: AppContext): void => {
  app.get("/api/fs/list", async (request, reply) => {
    const query = request.query as { storageId?: string; path?: string };
    if (!query.storageId) {
      return reply.status(400).send({ ok: false, error: "storageId is required" });
    }
    const storage = ctx.storageService.mustFind(query.storageId);
    const driver = ctx.drivers.resolve(storage);
    const entries = await driver.list(storage, query.path ?? "/");

    const withFolderSizes = entries.map((entry) => {
      if (entry.type !== "folder") {
        return entry;
      }
      const cached = ctx.folderSizeCache.get(entry.storageId, entry.path);
      return { ...entry, sizeBytes: cached };
    });

    return { ok: true, data: withFolderSizes };
  });

  app.get("/api/fs/folder-size", async (request, reply) => {
    const query = request.query as { storageId?: string; path?: string };
    if (!query.storageId || !query.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path are required" });
    }

    const storage = ctx.storageService.mustFind(query.storageId);
    const driver = ctx.drivers.resolve(storage);

    const cached = ctx.folderSizeCache.get(query.storageId, query.path);
    if (cached !== null) {
      return { ok: true, data: { sizeBytes: cached, cached: true } };
    }

    const task = ctx.taskManager.createTask("folder-size-scan", `Scan size ${query.path}`, query.path);
    void (async () => {
      task.status = "running";
      ctx.taskManager.touch(task);
      const size = await driver.folderSize(storage, query.path!);
      ctx.folderSizeCache.set(query.storageId!, query.path!, size);
      task.status = "completed";
      task.progress.percent = 100;
      task.progress.totalBytes = size;
      task.progress.bytesTransferred = size;
      ctx.taskManager.touch(task);
      await ctx.persist();
    })();

    return { ok: true, data: { sizeBytes: null, cached: false, taskId: task.id } };
  });

  app.post("/api/fs/mkdir", async (request, reply) => {
    const body = request.body as { storageId?: string; path?: string };
    if (!body.storageId || !body.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path are required" });
    }
    const storage = ctx.storageService.mustFind(body.storageId);
    const driver = ctx.drivers.resolve(storage);
    await driver.mkdir(storage, body.path);
    ctx.folderSizeCache.invalidate(body.storageId, body.path);
    await ctx.persist();
    return { ok: true, data: true };
  });

  app.post("/api/fs/delete", async (request, reply) => {
    const body = request.body as { storageId?: string; path?: string };
    if (!body.storageId || !body.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path are required" });
    }
    const storage = ctx.storageService.mustFind(body.storageId);
    const driver = ctx.drivers.resolve(storage);
    await driver.remove(storage, body.path);
    ctx.folderSizeCache.invalidate(body.storageId, body.path);
    await ctx.persist();
    return { ok: true, data: true };
  });

  app.post("/api/fs/copy", async (request, reply) => {
    const body = request.body as {
      sourceStorageId?: string;
      sourcePath?: string;
      destinationStorageId?: string;
      destinationPath?: string;
    };

    if (!body.sourceStorageId || !body.sourcePath || !body.destinationStorageId || !body.destinationPath) {
      return reply.status(400).send({ ok: false, error: "source and destination are required" });
    }

    const task = ctx.taskManager.createTask("copy", `Copy ${body.sourcePath} -> ${body.destinationPath}`, body.sourcePath, body.destinationPath);

    void (async () => {
      const source = mustLocalDriver(ctx, body.sourceStorageId!);
      const destination = mustLocalDriver(ctx, body.destinationStorageId!);
      const sourceAbs = source.driver.resolvePath(source.storage, body.sourcePath!);
      const destAbs = destination.driver.resolvePath(destination.storage, body.destinationPath!);
      await ctx.taskManager.runCopyTask(task, sourceAbs, destAbs);
      ctx.folderSizeCache.invalidate(body.destinationStorageId!, body.destinationPath!);
      await ctx.persist();
    })();

    return { ok: true, data: task };
  });

  app.post("/api/fs/move", async (request, reply) => {
    const body = request.body as {
      sourceStorageId?: string;
      sourcePath?: string;
      destinationStorageId?: string;
      destinationPath?: string;
    };

    if (!body.sourceStorageId || !body.sourcePath || !body.destinationStorageId || !body.destinationPath) {
      return reply.status(400).send({ ok: false, error: "source and destination are required" });
    }

    const copyTask = ctx.taskManager.createTask("move", `Move ${body.sourcePath} -> ${body.destinationPath}`, body.sourcePath, body.destinationPath);
    void (async () => {
      const source = mustLocalDriver(ctx, body.sourceStorageId!);
      const destination = mustLocalDriver(ctx, body.destinationStorageId!);
      const sourceAbs = source.driver.resolvePath(source.storage, body.sourcePath!);
      const destAbs = destination.driver.resolvePath(destination.storage, body.destinationPath!);
      await ctx.taskManager.runCopyTask(copyTask, sourceAbs, destAbs);
      await source.driver.remove(source.storage, body.sourcePath!);
      copyTask.status = "completed";
      copyTask.progress.percent = 100;
      ctx.taskManager.touch(copyTask);
      ctx.folderSizeCache.invalidate(body.sourceStorageId!, body.sourcePath!);
      ctx.folderSizeCache.invalidate(body.destinationStorageId!, body.destinationPath!);
      await ctx.persist();
    })();

    return { ok: true, data: copyTask };
  });

  app.post("/api/fs/upload", async (request, reply) => {
    const storageId = String((request.query as Record<string, string>).storageId ?? "");
    const path = String((request.query as Record<string, string>).path ?? "/");
    if (!storageId) {
      return reply.status(400).send({ ok: false, error: "storageId is required" });
    }

    const { storage, driver } = mustLocalDriver(ctx, storageId);
    const targetDir = driver.resolvePath(storage, path);
    const task = ctx.taskManager.createTask("upload", `Upload to ${path}`, path);
    task.status = "running";
    ctx.taskManager.touch(task);

    const files = request.files();
    let completed = 0;
    let totalBytes = 0;
    let bytesTransferred = 0;
    for await (const file of files) {
      const destination = `${targetDir}/${file.filename}`;
      await new Promise<void>((resolve, reject) => {
        file.file.on("data", (chunk: Buffer) => {
          bytesTransferred += chunk.length;
          task.progress.bytesTransferred = bytesTransferred;
          task.progress.totalBytes = Math.max(totalBytes, bytesTransferred);
          task.progress.percent =
            task.progress.totalBytes > 0
              ? Math.round((task.progress.bytesTransferred / task.progress.totalBytes) * 100)
              : 0;
          ctx.taskManager.touch(task);
        });

        file.file.pipe(createWriteStream(destination)).on("finish", resolve).on("error", reject);
      });

      const st = await stat(destination);
      totalBytes += st.size;
      completed += 1;
      task.progress.itemsCompleted = completed;
      task.progress.totalItems = Math.max(task.progress.totalItems, completed);
      ctx.taskManager.touch(task);
    }

    task.status = "completed";
    task.progress.percent = 100;
    ctx.taskManager.touch(task);
    await ctx.persist();
    return { ok: true, data: task };
  });

  app.get("/api/fs/download", async (request, reply) => {
    const query = request.query as { storageId?: string; path?: string; zip?: string };
    if (!query.storageId || !query.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path required" });
    }

    const { storage, driver } = mustLocalDriver(ctx, query.storageId);
    const absolute = driver.resolvePath(storage, query.path);
    const st = await stat(absolute);

    if (!st.isDirectory() || query.zip !== "1") {
      reply.header("Content-Disposition", `attachment; filename=\"${basename(query.path)}\"`);
      return reply.send(createReadStream(absolute));
    }

    reply.raw.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename=\"${basename(query.path)}.zip\"`
    });

    const archive = archiver("zip", { zlib: { level: 9 } });
    archive.directory(absolute, false);
    archive.finalize();
    return reply.send(archive);
  });
};
