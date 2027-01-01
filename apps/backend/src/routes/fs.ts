import { basename, join } from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import archiver from "archiver";
import mime from "mime-types";
import type { FileSystemEntry, StorageConfig } from "@mfm/shared";
import type { AppContext } from "../app-context.js";
import { toDriverError } from "../drivers/driver-error.js";
import { LocalStorageDriver } from "../drivers/local-storage-driver.js";
import { asArchiveCapable, type StorageDriver } from "../drivers/storage-driver.js";
import { copyBetweenStorages } from "../services/cross-storage-transfer.js";
import { bulkTransfer } from "../services/bulk-transfer.js";
import { parseByteRange } from "../utils/byte-range.js";
import { clampPercent, nowIso } from "../utils/format.js";
import type { ArchiveJob } from "../drivers/storage-driver.js";
import type { TaskItem } from "@mfm/shared";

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

export const isArchivePath = (path: string): boolean =>
  /\.(zip|7z|rar|tar|tgz|tar\.gz|tbz2|tar\.bz2|txz|tar\.xz|gz|bz2|xz)$/i.test(path);

const mustLocalDriver = (ctx: AppContext, storageId: string): { storage: StorageConfig; driver: LocalStorageDriver } => {
  const storage = ctx.storageService.mustFind(storageId);
  if (storage.provider !== "local") {
    throw new Error("Operation currently implemented for local driver only");
  }
  return { storage, driver: ctx.drivers.getLocalDriver() };
};

const ARCHIVE_POLL_MS = 1000;

// trackArchiveJob polls an agent-side compress/extract job and mirrors its byte progress into the
// task shown in the action view, with speed and ETA like the transfer tasks. A few consecutive poll
// errors are tolerated before the task is failed, so a blip does not kill a long job.
const trackArchiveJob = async (ctx: AppContext, task: TaskItem, job: ArchiveJob): Promise<void> => {
  const startedAt = Date.now();
  let consecutiveErrors = 0;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, ARCHIVE_POLL_MS));
    let status;
    try {
      status = await job.poll();
      consecutiveErrors = 0;
    } catch {
      consecutiveErrors += 1;
      if (consecutiveErrors >= 5) {
        throw new Error("Lost contact with the storage agent while tracking the archive job");
      }
      continue;
    }

    task.progress.totalBytes = status.totalBytes;
    task.progress.bytesTransferred = status.processedBytes;
    const elapsedSeconds = (Date.now() - startedAt) / 1000;
    task.progress.speedBytesPerSec = elapsedSeconds > 0 ? status.processedBytes / elapsedSeconds : 0;
    const remaining = status.totalBytes - status.processedBytes;
    task.progress.etaSeconds =
      task.progress.speedBytesPerSec > 0 && remaining > 0 ? Math.ceil(remaining / task.progress.speedBytesPerSec) : null;
    if (status.totalBytes > 0) {
      task.progress.percent = clampPercent((status.processedBytes / status.totalBytes) * 100);
    }
    task.updatedAt = nowIso();
    ctx.taskManager.touch(task);

    if (status.status === "completed") {
      return;
    }
    if (status.status === "failed") {
      throw new Error(status.error ?? "Archive job failed on the storage agent");
    }
  }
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

  app.post("/api/fs/create-file", async (request, reply) => {
    const body = request.body as { storageId?: string; path?: string };
    if (!body.storageId || !body.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path are required" });
    }
    const slash = body.path.lastIndexOf("/");
    const directory = slash <= 0 ? "/" : body.path.slice(0, slash);
    const filename = body.path.slice(slash + 1);
    if (!filename || filename === "." || filename === "..") {
      return reply.status(400).send({ ok: false, error: "A file name is required" });
    }
    if (/[/\\]/.test(filename)) {
      return reply.status(400).send({ ok: false, error: "File name cannot include / or \\" });
    }

    const storage = ctx.storageService.mustFind(body.storageId);
    const driver = ctx.drivers.resolve(storage);
    try {
      await driver.upload(storage, directory, [{ filename, data: Buffer.alloc(0) }]);
    } catch (error) {
      const mapped = toDriverError(error);
      return reply.status(502).send({ ok: false, error: mapped.message, code: mapped.code });
    }
    ctx.folderSizeCache.invalidate(body.storageId, directory);
    await ctx.persist();
    return { ok: true, data: true };
  });

  app.post("/api/fs/rename", async (request, reply) => {
    const body = request.body as { storageId?: string; path?: string; newName?: string };
    if (!body.storageId || !body.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path are required" });
    }
    const newName = body.newName?.trim();
    if (!newName) {
      return reply.status(400).send({ ok: false, error: "A new name is required" });
    }
    if (newName === "." || newName === "..") {
      return reply.status(400).send({ ok: false, error: "New name cannot be . or .." });
    }
    if (/[/\\]/.test(newName)) {
      return reply.status(400).send({ ok: false, error: "New name cannot include / or \\" });
    }

    const slash = body.path.lastIndexOf("/");
    const directory = slash <= 0 ? "/" : body.path.slice(0, slash);
    const currentName = body.path.slice(slash + 1);
    if (newName === currentName) {
      // Nothing to do when the name did not change.
      return { ok: true, data: { path: body.path } };
    }

    const storage = ctx.storageService.mustFind(body.storageId);
    const driver = ctx.drivers.resolve(storage);

    // One listing of the parent answers both checks: the source must exist, and the new
    // name must be free. Works for every driver since all implement list().
    let siblings: FileSystemEntry[];
    try {
      siblings = await driver.list(storage, directory);
    } catch (error) {
      const mapped = toDriverError(error);
      const status = mapped.code === "PATH_NOT_FOUND" ? 404 : 502;
      return reply.status(status).send({ ok: false, error: mapped.message, code: mapped.code });
    }
    if (!siblings.some((entry) => entry.name === currentName)) {
      return reply.status(404).send({ ok: false, error: `${body.path} no longer exists`, code: "PATH_NOT_FOUND" });
    }
    if (siblings.some((entry) => entry.name === newName)) {
      return reply.status(409).send({ ok: false, error: `A file or folder named ${newName} already exists` });
    }

    // join() keeps root-level destinations single-slashed ("/new.txt", not "//new.txt"),
    // which matters because remote drivers treat "//" as a distinct key or URL.
    const destinationPath = join(directory, newName);
    try {
      await driver.move(storage, body.path, destinationPath);
    } catch (error) {
      const mapped = toDriverError(error);
      const status = mapped.code === "PATH_NOT_FOUND" ? 404 : 502;
      return reply.status(status).send({ ok: false, error: mapped.message, code: mapped.code });
    }
    ctx.folderSizeCache.invalidate(body.storageId, directory);
    await ctx.persist();
    return { ok: true, data: { path: destinationPath } };
  });

  // Duplicates a file with a ".bak" suffix appended (test1.json -> test1.json.bak).
  // An existing backup is replaced first, so the semantics are the same on every driver.
  app.post("/api/fs/backup", async (request, reply) => {
    const body = request.body as { storageId?: string; path?: string };
    if (!body.storageId || !body.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path are required" });
    }
    const slash = body.path.lastIndexOf("/");
    const directory = slash <= 0 ? "/" : body.path.slice(0, slash);
    const name = body.path.slice(slash + 1);
    if (!name) {
      return reply.status(400).send({ ok: false, error: "A file path is required" });
    }

    const storage = ctx.storageService.mustFind(body.storageId);
    const driver = ctx.drivers.resolve(storage);

    // One parent listing confirms the source exists and is a file, and spots an old backup.
    let siblings: FileSystemEntry[];
    try {
      siblings = await driver.list(storage, directory);
    } catch (error) {
      const mapped = toDriverError(error);
      const status = mapped.code === "PATH_NOT_FOUND" ? 404 : 502;
      return reply.status(status).send({ ok: false, error: mapped.message, code: mapped.code });
    }
    const source = siblings.find((entry) => entry.name === name);
    if (!source) {
      return reply.status(404).send({ ok: false, error: `${body.path} no longer exists`, code: "PATH_NOT_FOUND" });
    }
    if (source.type !== "file") {
      return reply.status(400).send({ ok: false, error: "Only files can be backed up" });
    }

    const backupPath = join(directory, `${name}.bak`);
    try {
      if (siblings.some((entry) => entry.name === `${name}.bak`)) {
        await driver.remove(storage, backupPath);
      }
      await driver.copy(storage, body.path, backupPath);
    } catch (error) {
      const mapped = toDriverError(error);
      const status = mapped.code === "PATH_NOT_FOUND" ? 404 : 502;
      return reply.status(status).send({ ok: false, error: mapped.message, code: mapped.code });
    }
    ctx.folderSizeCache.invalidate(body.storageId, directory);
    await ctx.persist();
    return { ok: true, data: { path: backupPath } };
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

        const sourceStorage = ctx.storageService.mustFind(body.sourceStorageId!);
        const destinationStorage = ctx.storageService.mustFind(body.destinationStorageId!);

        if (sourceStorage.provider === "local" && destinationStorage.provider === "local") {
          // Both storages live on this machine: stream through the filesystem instead of buffering.
          const source = mustLocalDriver(ctx, body.sourceStorageId!);
          const destination = mustLocalDriver(ctx, body.destinationStorageId!);
          const sourceAbs = source.driver.resolvePath(source.storage, body.sourcePath!);
          const destAbs = destination.driver.resolvePath(destination.storage, body.destinationPath!);
          await ctx.taskManager.runCopyTask(task, sourceAbs, destAbs);
        } else {
          await copyBetweenStorages(
            ctx.taskManager,
            task,
            { storage: sourceStorage, driver: ctx.drivers.resolve(sourceStorage), path: body.sourcePath! },
            { storage: destinationStorage, driver: ctx.drivers.resolve(destinationStorage), path: body.destinationPath! }
          );
        }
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

        const sourceStorage = ctx.storageService.mustFind(body.sourceStorageId!);
        const destinationStorage = ctx.storageService.mustFind(body.destinationStorageId!);

        if (sourceStorage.provider === "local" && destinationStorage.provider === "local") {
          // Both storages live on this machine: stream through the filesystem instead of buffering.
          const source = mustLocalDriver(ctx, body.sourceStorageId!);
          const destination = mustLocalDriver(ctx, body.destinationStorageId!);
          const sourceAbs = source.driver.resolvePath(source.storage, body.sourcePath!);
          const destAbs = destination.driver.resolvePath(destination.storage, body.destinationPath!);
          await ctx.taskManager.runCopyTask(copyTask, sourceAbs, destAbs);
        } else {
          await copyBetweenStorages(
            ctx.taskManager,
            copyTask,
            { storage: sourceStorage, driver: ctx.drivers.resolve(sourceStorage), path: body.sourcePath! },
            { storage: destinationStorage, driver: ctx.drivers.resolve(destinationStorage), path: body.destinationPath! }
          );
        }
        // A cancelled copy returns without throwing; deleting the source afterwards would
        // destroy data that was never fully transferred.
        if (ctx.taskManager.isCancelled(copyTask.id)) {
          return;
        }
        await ctx.drivers.resolve(sourceStorage).remove(sourceStorage, body.sourcePath!);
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

  // Bulk copy/move: several source items to one destination folder as a single task with
  // aggregate progress. Same-storage items use server-side driver copy/move; cross-storage
  // items relay through the backend (see services/bulk-transfer.ts).
  app.post("/api/fs/bulk", async (request, reply) => {
    const body = request.body as {
      mode?: string;
      items?: Array<{ sourceStorageId?: string; sourcePath?: string }>;
      destinationStorageId?: string;
      destinationPath?: string;
    };
    if (body.mode !== "copy" && body.mode !== "move") {
      return reply.status(400).send({ ok: false, error: "mode must be copy or move" });
    }
    if (!Array.isArray(body.items) || body.items.length === 0) {
      return reply.status(400).send({ ok: false, error: "items must be a non-empty array" });
    }
    if (!body.destinationStorageId || !body.destinationPath) {
      return reply.status(400).send({ ok: false, error: "destinationStorageId and destinationPath are required" });
    }
    for (const item of body.items) {
      if (!item.sourceStorageId || !item.sourcePath) {
        return reply.status(400).send({ ok: false, error: "each item needs sourceStorageId and sourcePath" });
      }
    }

    let destinationStorage: StorageConfig;
    const sources: Array<{ storage: StorageConfig; driver: StorageDriver; path: string }> = [];
    try {
      destinationStorage = ctx.storageService.mustFind(body.destinationStorageId);
      for (const item of body.items) {
        sources.push({
          storage: ctx.storageService.mustFind(item.sourceStorageId!),
          driver: ctx.drivers.resolve(ctx.storageService.mustFind(item.sourceStorageId!)),
          path: item.sourcePath!
        });
      }
    } catch {
      return reply.status(404).send({ ok: false, error: "Storage not found" });
    }

    const task = ctx.taskManager.createTask(
      body.mode,
      `Bulk ${body.mode} ${sources.length} item(s) -> ${body.destinationPath}`,
      sources[0]!.path,
      body.destinationPath
    );

    void (async () => {
      try {
        await bulkTransfer(
          ctx.taskManager,
          task,
          sources,
          { storage: destinationStorage, driver: ctx.drivers.resolve(destinationStorage), path: body.destinationPath! },
          body.mode as "copy" | "move"
        );
      } catch (error) {
        task.status = "failed";
        task.errorLog = error instanceof Error ? error.message : String(error);
        ctx.taskManager.touch(task);
      }
      // Invalidate folder size caches on both sides: the destination gained entries and every
      // source folder lost (or kept) content. Prefix "/" clears a whole storage's cache, which
      // also covers ancestor folders whose sizes changed.
      ctx.folderSizeCache.invalidate(body.destinationStorageId!, "/");
      for (const item of body.items!) {
        ctx.folderSizeCache.invalidate(item.sourceStorageId!, "/");
      }
      await ctx.persist();
    })();

    return { ok: true, data: task };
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

    const storage = ctx.storageService.mustFind(body.storageId);
    const driver = ctx.drivers.resolve(storage);
    const archiveDriver = asArchiveCapable(driver);
    if (!archiveDriver && storage.provider !== "local") {
      return reply.status(400).send({ ok: false, error: "Extraction is supported on local and agent storages only" });
    }

    const task = ctx.taskManager.createTask("extract", `Extract ${body.archivePath} -> ${body.destinationPath}`, body.archivePath, body.destinationPath);
    task.status = "running";
    ctx.taskManager.touch(task);

    void (async () => {
      try {
        if (archiveDriver) {
          // The agent unpacks the archive on the storage itself, with zip-slip protection.
          const job = await archiveDriver.extract(storage, body.archivePath!, body.destinationPath!);
          await trackArchiveJob(ctx, task, job);
        } else {
          const local = mustLocalDriver(ctx, body.storageId!);
          const archiveAbs = local.driver.resolvePath(local.storage, body.archivePath!);
          const destinationAbs = local.driver.resolvePath(local.storage, body.destinationPath!);

          await (await import("node:fs/promises")).mkdir(destinationAbs, { recursive: true });

          // Use 7z for broad archive support (zip/7z/rar/tar/gz/bz2/xz and others supported by p7zip).
          await execFileAsync("7z", ["x", "-y", `-o${destinationAbs}`, archiveAbs], {
            maxBuffer: 10 * 1024 * 1024
          });
        }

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

  app.post("/api/fs/compress", async (request, reply) => {
    const body = request.body as { storageId?: string; paths?: string[]; name?: string; destinationDir?: string };
    if (!body.storageId || !Array.isArray(body.paths) || body.paths.length === 0) {
      return reply.status(400).send({ ok: false, error: "storageId and paths are required" });
    }

    const storage = ctx.storageService.mustFind(body.storageId);
    const driver = ctx.drivers.resolve(storage);

    const parentOf = (path: string): string => {
      const normalized = path.replace(/\/+$/, "");
      const index = normalized.lastIndexOf("/");
      return index <= 0 ? "/" : normalized.slice(0, index);
    };

    // Without an explicit destination the archive lands next to the first selected item.
    const destinationDir = body.destinationDir?.trim() ? body.destinationDir.trim() : parentOf(body.paths[0]!);
    const baseName = (body.name?.trim() || (body.paths.length === 1 ? basename(body.paths[0]!) : "Archive"))
      .replace(/\.zip$/i, "");
    // 7z-style tools would merge into an existing zip; pick the next free name instead.
    const existingNames = new Set((await driver.list(storage, destinationDir)).map((entry) => entry.name));
    let destinationName = `${baseName}.zip`;
    for (let i = 1; existingNames.has(destinationName); i += 1) {
      destinationName = `${baseName}-${i}.zip`;
    }
    const destinationPath = join(destinationDir, destinationName);
    const archiveDriver = asArchiveCapable(driver);

    const task = ctx.taskManager.createTask(
      "zip",
      `Compress ${body.paths.length} item(s) -> ${destinationName}`,
      body.paths[0]!,
      destinationPath
    );
    task.status = "running";
    ctx.taskManager.touch(task);

    void (async () => {
      try {
        if (archiveDriver) {
          // The agent builds the archive on the storage itself, so file data never transits the backend.
          const job = await archiveDriver.compress(storage, body.paths!, destinationPath);
          await trackArchiveJob(ctx, task, job);
        } else {
          // With several sources, each keeps its own name at the zip root to avoid filename collisions.
          const files: Array<{ sourcePath: string; archivePath: string }> = [];
          for (const path of body.paths!) {
            const prefix = body.paths!.length > 1 ? basename(path) : "";
            // list() only works on folders, so check the parent listing to spot plain file sources.
            const name = basename(path.replace(/\/+$/, ""));
            const entry = (await driver.list(storage, parentOf(path))).find((item) => item.name === name);
            if (entry && entry.type === "file") {
              files.push({ sourcePath: entry.path, archivePath: prefix ? `${prefix}/${entry.name}` : entry.name });
            } else {
              files.push(...(await collectFilesRecursively(storage, driver, path, new Set(), prefix)));
            }
          }

          // The archive is built in memory so any driver can store the result through upload().
          const chunks: Array<Buffer> = [];
          const archive = archiver("zip", { zlib: { level: 9 } });
          archive.on("data", (chunk: Buffer) => chunks.push(chunk));
          const finished = new Promise<void>((resolve, reject) => {
            archive.on("end", () => resolve());
            archive.on("error", (error: unknown) => reject(error));
          });

          for (const [index, file] of files.entries()) {
            const data = await driver.download(storage, file.sourcePath);
            archive.append(data, { name: file.archivePath });
            task.progress.percent = Math.round(((index + 1) / files.length) * 100);
            task.updatedAt = new Date().toISOString();
            ctx.taskManager.touch(task);
          }
          await archive.finalize();
          await finished;

          await driver.upload(storage, destinationDir, [{ filename: destinationName, data: Buffer.concat(chunks) }]);
        }

        task.status = "completed";
        task.progress.percent = 100;
        task.updatedAt = new Date().toISOString();
        ctx.taskManager.touch(task);
        ctx.folderSizeCache.invalidate(body.storageId!, destinationDir);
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

  // Browsers cannot decode every video codec (3gp/H.263, wmv, avi...): the player shows black with
  // sound or refuses the file. This route pipes the file through ffmpeg into a fragmented MP4 that
  // the player can start before the transcode finishes. It needs ffmpeg on the host.
  app.get("/api/fs/transcode", async (request, reply) => {
    const query = request.query as { storageId?: string; path?: string };
    if (!query.storageId || !query.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path required" });
    }
    if (!(await ffmpegAvailable())) {
      return reply.status(501).send({ ok: false, error: "Server-side transcoding needs ffmpeg installed on the host" });
    }

    const storage = ctx.storageService.mustFind(query.storageId);
    const driver = ctx.drivers.resolve(storage);
    let data: Buffer;
    try {
      data = await driver.download(storage, query.path);
    } catch (error) {
      const mapped = toDriverError(error);
      return reply.status(502).send({ ok: false, error: mapped.message, code: mapped.code });
    }

    const asciiName = query.path.replace(/[^A-Za-z0-9._-]/g, "_").replace(/"/g, "");
    reply.raw.writeHead(200, {
      "Content-Type": "video/mp4",
      "Content-Disposition": `inline; filename="${asciiName}.mp4"`,
      "Cache-Control": "no-store"
    });

    const ffmpeg = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        // A fragmented MP4 can start playing while ffmpeg is still encoding.
        "-movflags",
        "frag_keyframe+empty_moov+default_base_moof",
        "-f",
        "mp4",
        "pipe:1"
      ],
      { stdio: ["pipe", "pipe", "pipe"] }
    );

    let stderrTail = "";
    ffmpeg.stderr.on("data", (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString()}`.slice(-2000);
    });
    // The player aborts the request when it has enough data or on seek; stop encoding then.
    reply.raw.on("close", () => {
      ffmpeg.kill("SIGKILL");
    });
    // EPIPE when ffmpeg dies before reading the whole file; the close handler above reports it.
    ffmpeg.stdin.on("error", () => {});
    ffmpeg.stdout.pipe(reply.raw);
    ffmpeg.stdin.end(data);

    await new Promise<void>((resolve) => {
      ffmpeg.on("close", () => resolve());
    });
    if (stderrTail.length > 0) {
      request.log.warn({ path: query.path, stderr: stderrTail }, "ffmpeg transcode reported errors");
    }
    return reply;
  });
};

// Checked once per process: ffmpeg is optional, so the player only offers transcoding when it exists.
let ffmpegCheck: Promise<boolean> | null = null;
export const ffmpegAvailable = (): Promise<boolean> => {
  if (ffmpegCheck === null) {
    ffmpegCheck = execFileAsync("ffmpeg", ["-version"]).then(
      () => true,
      () => false
    );
  }
  return ffmpegCheck;
};
