import { basename } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import archiver from "archiver";
import mime from "mime-types";
import type { FileSystemEntry, StorageConfig } from "@mfm/shared";
import type { AppContext } from "../app-context.js";
import { toDriverError } from "../drivers/driver-error.js";
import { LocalStorageDriver } from "../drivers/local-storage-driver.js";
import type { StorageDriver } from "../drivers/storage-driver.js";
import { parseByteRange } from "../utils/byte-range.js";

const execFileAsync = promisify(execFile);

// Drivers return whole files, and a video player sends one Range request per seek or buffer step.
// Keep recently read files briefly so those requests do not download the same file again.
const RANGE_CACHE_TTL_MS = 60_000;
const RANGE_CACHE_MAX_BYTES = 512 * 1024 * 1024;
const rangeCache = new Map<string, { data: Buffer; expiresAt: number }>();

const readForRange = async (storage: StorageConfig, driver: StorageDriver, path: string): Promise<Buffer> => {
  const key = `${storage.id}\u0000${path}`;
  const now = Date.now();
  for (const [cachedKey, entry] of rangeCache) {
    if (entry.expiresAt <= now) {
      rangeCache.delete(cachedKey);
    }
  }

  const cached = rangeCache.get(key);
  if (cached) {
    return cached.data;
  }

  const data = await driver.download(storage, path);
  if (data.length <= RANGE_CACHE_MAX_BYTES) {
    rangeCache.set(key, { data, expiresAt: now + RANGE_CACHE_TTL_MS });
    let totalBytes = 0;
    for (const entry of rangeCache.values()) {
      totalBytes += entry.data.length;
    }
    for (const [cachedKey, entry] of rangeCache) {
      if (totalBytes <= RANGE_CACHE_MAX_BYTES) {
        break;
      }
      rangeCache.delete(cachedKey);
      totalBytes -= entry.data.length;
    }
  }
  return data;
};

// Inline responses are only used for images, videos, and text. Anything else is served as plain text so a
// file cannot run as HTML on this origin.
const inlineContentType = (name: string): string => {
  const type = mime.lookup(name);
  if (type && (type.startsWith("image/") || type.startsWith("video/"))) {
    return type;
  }
  return "text/plain; charset=utf-8";
};

const contentDisposition = (kind: "attachment" | "inline", name: string): string => {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
};

const isArchivePath = (path: string): boolean =>
  /\.(zip|7z|rar|tar|tgz|tar\.gz|tbz2|tar\.bz2|txz|tar\.xz|gz|bz2|xz)$/i.test(path);

const mustLocalDriver = (ctx: AppContext, storageId: string): { storage: StorageConfig; driver: LocalStorageDriver } => {
  const storage = ctx.storageService.mustFind(storageId);
  if (storage.provider !== "local") {
    throw new Error("Operation currently implemented for local driver only");
  }
  return { storage, driver: ctx.drivers.getLocalDriver() };
};

const collectFilesRecursively = async (
  storage: StorageConfig,
  driver: StorageDriver,
  path: string,
  seen: Set<string> = new Set(),
  archivePrefix = ""
): Promise<Array<{ sourcePath: string; archivePath: string }>> => {
  const normalizedPath = path || "/";
  if (seen.has(normalizedPath)) {
    return [];
  }
  seen.add(normalizedPath);

  const entries = await driver.list(storage, normalizedPath);
  const files: Array<{ sourcePath: string; archivePath: string }> = [];

  for (const entry of entries) {
    const entryArchivePath = archivePrefix ? `${archivePrefix}/${entry.name}` : entry.name;
    if (entry.type === "file") {
      files.push({ sourcePath: entry.path, archivePath: entryArchivePath });
      continue;
    }

    const nested = await collectFilesRecursively(storage, driver, entry.path, seen, entryArchivePath);
    files.push(...nested);
  }

  return files;
};

export const registerFsRoutes = (app: FastifyInstance, ctx: AppContext): void => {
  app.get("/api/fs/list", async (request, reply) => {
    const query = request.query as { storageId?: string; path?: string };
    if (!query.storageId) {
      return reply.status(400).send({ ok: false, error: "storageId is required" });
    }
    const storage = ctx.storageService.mustFind(query.storageId);
    const driver = ctx.drivers.resolve(storage);
    let entries: FileSystemEntry[];
    try {
      entries = await driver.list(storage, query.path ?? "/");
    } catch (error) {
      const mapped = toDriverError(error);
      return reply.status(502).send({ ok: false, error: mapped.message, code: mapped.code });
    }

    const withFolderSizes = entries.map((entry) => {
      if (entry.type !== "folder") {
        return entry;
      }
      const cached = ctx.folderSizeCache.get(entry.storageId, entry.path);
      return { ...entry, sizeBytes: cached };
    });

    return { ok: true, data: withFolderSizes };
  });

  const inFlightFolderSizes = new Set<string>();
  const unavailableFolderSizes = new Set<string>();

  // Sizes are indexed in the background. The result is pushed to the browser on the tasks stream as a "folder-size" event.
  // refresh=1 ignores the saved size and rescans; the previous value stays visible until the new one arrives.
  app.get("/api/fs/folder-size", async (request, reply) => {
    const query = request.query as { storageId?: string; path?: string; refresh?: string };
    if (!query.storageId || !query.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path are required" });
    }

    const { storageId, path } = { storageId: query.storageId, path: query.path };
    const storage = ctx.storageService.mustFind(storageId);
    const driver = ctx.drivers.resolve(storage);
    const key = `${storageId}:${path}`;

    if (query.refresh !== "1") {
      const cached = ctx.folderSizeCache.get(storageId, path);
      if (cached !== null) {
        return { ok: true, data: { sizeBytes: cached, cached: true } };
      }

      if (unavailableFolderSizes.has(key)) {
        return { ok: true, data: { sizeBytes: null, cached: false, unavailable: true } };
      }
    }

    if (!inFlightFolderSizes.has(key)) {
      inFlightFolderSizes.add(key);
      void (async () => {
        try {
          const size = await driver.folderSize(storage, path);
          ctx.folderSizeCache.set(storageId, path, size);
          unavailableFolderSizes.delete(key);
          ctx.folderSizeCache.publish({ storageId, path, sizeBytes: size, unavailable: false });
        } catch (error) {
          request.log.warn({ err: error, storageId, path }, "Folder size scan failed");
          unavailableFolderSizes.add(key);
          ctx.folderSizeCache.publish({ storageId, path, sizeBytes: null, unavailable: true });
        } finally {
          inFlightFolderSizes.delete(key);
          await ctx.persist();
        }
      })();
    }

    return { ok: true, data: { sizeBytes: null, cached: false, pending: true } };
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
      try {
        if (body.sourceStorageId === body.destinationStorageId) {
          const storage = ctx.storageService.mustFind(body.sourceStorageId!);
          const driver = ctx.drivers.resolve(storage);
          await driver.copy(storage, body.sourcePath!, body.destinationPath!);
          task.status = "completed";
          task.progress.percent = 100;
          ctx.taskManager.touch(task);
          ctx.folderSizeCache.invalidate(body.destinationStorageId!, body.destinationPath!);
          await ctx.persist();
          return;
        }

        const source = mustLocalDriver(ctx, body.sourceStorageId!);
        const destination = mustLocalDriver(ctx, body.destinationStorageId!);
        const sourceAbs = source.driver.resolvePath(source.storage, body.sourcePath!);
        const destAbs = destination.driver.resolvePath(destination.storage, body.destinationPath!);
        await ctx.taskManager.runCopyTask(task, sourceAbs, destAbs);
        ctx.folderSizeCache.invalidate(body.destinationStorageId!, body.destinationPath!);
        await ctx.persist();
      } catch (error) {
        task.status = "failed";
        task.errorLog = error instanceof Error ? error.message : String(error);
        ctx.taskManager.touch(task);
      }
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
      try {
        if (body.sourceStorageId === body.destinationStorageId) {
          const storage = ctx.storageService.mustFind(body.sourceStorageId!);
          const driver = ctx.drivers.resolve(storage);
          await driver.move(storage, body.sourcePath!, body.destinationPath!);
          copyTask.status = "completed";
          copyTask.progress.percent = 100;
          ctx.taskManager.touch(copyTask);
          ctx.folderSizeCache.invalidate(body.sourceStorageId!, body.sourcePath!);
          ctx.folderSizeCache.invalidate(body.destinationStorageId!, body.destinationPath!);
          await ctx.persist();
          return;
        }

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
      } catch (error) {
        copyTask.status = "failed";
        copyTask.errorLog = error instanceof Error ? error.message : String(error);
        ctx.taskManager.touch(copyTask);
      }
    })();

    return { ok: true, data: copyTask };
  });

  app.post("/api/fs/upload", async (request, reply) => {
    const storageId = String((request.query as Record<string, string>).storageId ?? "");
    const path = String((request.query as Record<string, string>).path ?? "/");
    if (!storageId) {
      return reply.status(400).send({ ok: false, error: "storageId is required" });
    }

    const storage = ctx.storageService.mustFind(storageId);
    const driver = ctx.drivers.resolve(storage);
    const task = ctx.taskManager.createTask("upload", `Upload to ${path}`, path);
    task.status = "running";
    ctx.taskManager.touch(task);

    const files = request.files();
    const uploadFiles: Array<{ filename: string; data: Buffer }> = [];
    let completed = 0;
    let totalBytes = 0;
    let bytesTransferred = 0;

    for await (const file of files) {
      const chunks: Buffer[] = [];
      for await (const chunk of file.file) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        chunks.push(buffer);
        bytesTransferred += buffer.length;
        task.progress.bytesTransferred = bytesTransferred;
        task.progress.totalBytes = Math.max(totalBytes, bytesTransferred);
        task.progress.percent =
          task.progress.totalBytes > 0
            ? Math.round((task.progress.bytesTransferred / task.progress.totalBytes) * 100)
            : 0;
        ctx.taskManager.touch(task);
      }

      const data = Buffer.concat(chunks);
      totalBytes += data.length;
      uploadFiles.push({ filename: file.filename, data });
      completed += 1;
      task.progress.itemsCompleted = completed;
      task.progress.totalItems = Math.max(task.progress.totalItems, completed);
      ctx.taskManager.touch(task);
    }

    await driver.upload(storage, path, uploadFiles);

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
    const query = request.query as { storageId?: string; path?: string; zip?: string; disposition?: string };
    if (!query.storageId || !query.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path required" });
    }

    const storage = ctx.storageService.mustFind(query.storageId);
    const driver = ctx.drivers.resolve(storage);

    if (query.zip !== "1") {
      const name = basename(query.path);
      const inline = query.disposition === "inline";
      const range = request.headers.range;
      const data = range ? await readForRange(storage, driver, query.path) : await driver.download(storage, query.path);

      reply.header("Accept-Ranges", "bytes");
      reply.header("Content-Type", inline ? inlineContentType(name) : "application/octet-stream");
      reply.header("Content-Disposition", contentDisposition(inline ? "inline" : "attachment", name));
      reply.header("X-Content-Type-Options", "nosniff");
      if (inline) {
        reply.header("Content-Security-Policy", "sandbox");
      }

      const span = parseByteRange(range, data.length);
      if (span === "unsatisfiable") {
        reply.header("Content-Range", `bytes */${data.length}`);
        return reply.status(416).send();
      }
      if (span) {
        reply.header("Content-Range", `bytes ${span.start}-${span.end}/${data.length}`);
        return reply.status(206).send(data.subarray(span.start, span.end + 1));
      }
      return reply.send(data);
    }

    reply.raw.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename=\"${basename(query.path)}.zip\"`
    });

    const archive = archiver("zip", { zlib: { level: 9 } });
    const files = await collectFilesRecursively(storage, driver, query.path);
    for (const file of files) {
      const data = await driver.download(storage, file.sourcePath);
      archive.append(data, { name: file.archivePath });
    }
    archive.finalize();
    return reply.send(archive);
  });
};
