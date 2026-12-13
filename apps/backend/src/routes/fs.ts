import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import archiver from "archiver";
import type { StorageConfig } from "@mfm/shared";
import type { AppContext } from "../app-context.js";
import { LocalStorageDriver } from "../drivers/local-storage-driver.js";

const execFileAsync = promisify(execFile);

const isArchivePath = (path: string): boolean =>
  /\.(zip|7z|rar|tar|tgz|tar\.gz|tbz2|tar\.bz2|txz|tar\.xz|gz|bz2|xz)$/i.test(path);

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

  app.post("/api/fs/extract", async (request, reply) => {
    const body = request.body as { storageId?: string; archivePath?: string; destinationPath?: string };
    if (!body.storageId || !body.archivePath || !body.destinationPath) {
      return reply.status(400).send({ ok: false, error: "storageId, archivePath and destinationPath are required" });
    }
    if (!isArchivePath(body.archivePath)) {
      return reply.status(400).send({ ok: false, error: "Selected file is not a supported archive" });
    }

    const task = ctx.taskManager.createTask("extract", `Extract ${body.archivePath} -> ${body.destinationPath}`, body.archivePath, body.destinationPath);
    task.status = "running";
    ctx.taskManager.touch(task);

    void (async () => {
      try {
        const { storage, driver } = mustLocalDriver(ctx, body.storageId!);
        const archiveAbs = driver.resolvePath(storage, body.archivePath!);
        const destinationAbs = driver.resolvePath(storage, body.destinationPath!);

        await (await import("node:fs/promises")).mkdir(destinationAbs, { recursive: true });

        // Use 7z for broad archive support (zip/7z/rar/tar/gz/bz2/xz and others supported by p7zip).
        await execFileAsync("7z", ["x", "-y", `-o${destinationAbs}`, archiveAbs], {
          maxBuffer: 10 * 1024 * 1024
        });

        task.status = "completed";
        task.progress.percent = 100;
        task.updatedAt = new Date().toISOString();
        ctx.taskManager.touch(task);
        ctx.folderSizeCache.invalidate(body.storageId!, body.destinationPath!);
        await ctx.persist();
      } catch (error) {
        task.status = "failed";
        task.errorLog = error instanceof Error ? error.message : String(error);
        ctx.taskManager.touch(task);
      }
    })();

    return { ok: true, data: task };
  });

  app.get("/api/fs/validate-sizes", async (request, reply) => {
    const query = request.query as { storageId?: string; path?: string };
    if (!query.storageId || !query.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path are required" });
    }

    const storage = ctx.storageService.mustFind(query.storageId);
    const driver = ctx.drivers.resolve(storage);

    const seen = new Set<string>();
    let totalFiles = 0;
    let totalFolders = 0;
    let totalBytes = 0;

    const results: Array<{ path: string; type: "file" | "folder"; sizeBytes: number | null }> = [];

    const walk = async (folderPath: string): Promise<void> => {
      if (seen.has(folderPath)) {
        return;
      }
      seen.add(folderPath);

      const entries = await driver.list(storage, folderPath);
      for (const entry of entries) {
        if (entry.type === "file") {
          totalFiles += 1;
          if (typeof entry.sizeBytes === "number") {
            totalBytes += entry.sizeBytes;
          }
          results.push({ path: entry.path, type: "file", sizeBytes: entry.sizeBytes });
          continue;
        }

        totalFolders += 1;
        const folderSize = await driver.folderSize(storage, entry.path);
        totalBytes += folderSize;
        results.push({ path: entry.path, type: "folder", sizeBytes: folderSize });
        ctx.folderSizeCache.set(query.storageId!, entry.path, folderSize);
        await walk(entry.path);
      }
    };

    await walk(query.path);
    await ctx.persist();

    return {
      ok: true,
      data: {
        path: query.path,
        totalFiles,
        totalFolders,
        totalEntries: totalFiles + totalFolders,
        aggregateBytes: totalBytes,
        entries: results
      }
    };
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
