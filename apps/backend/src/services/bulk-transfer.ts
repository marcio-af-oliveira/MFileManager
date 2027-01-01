import { basename, join } from "node:path";
import type { FileSystemEntry, StorageConfig, TaskItem } from "@mfm/shared";
import { describeError } from "../drivers/driver-error.js";
import type { StorageDriver } from "../drivers/storage-driver.js";
import { clampPercent, nowIso } from "../utils/format.js";
import type { TaskManager } from "./task-manager.js";
import type { TransferEndpoint } from "./cross-storage-transfer.js";

export interface BulkSourceItem extends TransferEndpoint {}

interface PlannedFile {
  sourcePath: string;
  destinationDir: string;
  name: string;
  sizeBytes: number | null;
}

interface PlannedItem {
  source: BulkSourceItem;
  name: string;
  destinationDir: string;
  sameStorage: boolean;
  // Cross-storage items only: folders to create (empty folders preserved) and files to relay.
  folders: string[];
  files: PlannedFile[];
  ok: boolean;
  errors: string[];
}

// bulkTransfer runs a whole bulk copy/move as ONE task. Planning is read-only; execution
// processes items in order through the generic StorageDriver interface:
// - same storage: one server-side driver.copy/driver.move call per item;
// - cross storage: each file is downloaded and uploaded through the backend, with aggregate
//   progress (percent, bytes, items, current file, speed, ETA) and cancellation between files.
// Name conflicts skip the item with a clear log entry. For moves, a source item is deleted
// only after every one of its destination writes is verified; failed or unverified items
// keep their source. A cancelled task stops between files and deletes nothing further.
export const bulkTransfer = async (
  taskManager: TaskManager,
  task: TaskItem,
  sources: BulkSourceItem[],
  destination: TransferEndpoint,
  mode: "copy" | "move"
): Promise<void> => {
  const finish = (status: TaskItem["status"], errors: string[]): void => {
    task.status = status;
    if (errors.length > 0) {
      task.errorLog = errors.join(" | ");
    }
    if (status === "completed") {
      task.progress.percent = 100;
      task.progress.etaSeconds = 0;
    }
    task.updatedAt = nowIso();
    taskManager.touch(task);
  };

  if (taskManager.isCancelled(task.id)) {
    finish("cancelled", []);
    return;
  }

  // ---------- Planning (read-only) ----------
  const items: PlannedItem[] = [];
  for (const source of sources) {
    const name = basename(source.path.replace(/\/+$/, ""));
    const item: PlannedItem = {
      source,
      name,
      destinationDir: join(destination.path, name),
      sameStorage: source.storage.id === destination.storage.id,
      folders: [],
      files: [],
      ok: true,
      errors: []
    };
    items.push(item);

    try {
      const existing = await destination.driver.list(destination.storage, destination.path).catch(() => [] as FileSystemEntry[]);
      if (existing.some((entry) => entry.name === name)) {
        item.ok = false;
        item.errors.push(`${name}: destination already contains an entry with this name; skipped`);
        continue;
      }

      if (item.sameStorage) {
        continue; // handled in one driver call during execution
      }

      let children: FileSystemEntry[] | null = null;
      try {
        children = await source.driver.list(source.storage, source.path);
      } catch {
        children = null;
      }

      if (!children) {
        // Not listable: treat as a single file; the download surfaces the precise error.
        item.files.push({ sourcePath: source.path, destinationDir: destination.path, name, sizeBytes: null });
        continue;
      }

      item.folders.push(item.destinationDir);
      const walk = async (sourceDir: string, targetDir: string): Promise<void> => {
        const entries = await source.driver.list(source.storage, sourceDir);
        for (const entry of entries) {
          const childSource = join(sourceDir, entry.name);
          const childTarget = join(targetDir, entry.name);
          if (entry.type === "folder") {
            item.folders.push(childTarget);
            await walk(childSource, childTarget);
          } else {
            item.files.push({ sourcePath: childSource, destinationDir: targetDir, name: entry.name, sizeBytes: entry.sizeBytes });
          }
        }
      };
      await walk(source.path, item.destinationDir);
    } catch (error) {
      item.ok = false;
      item.errors.push(`${name}: ${describeError(error)}`);
    }
  }

  const allFiles = items.flatMap((item) => item.files);
  task.progress.totalItems = allFiles.length + items.filter((item) => item.sameStorage && item.ok).length;
  task.progress.totalBytes = allFiles.reduce((total, file) => total + (file.sizeBytes ?? 0), 0);
  task.status = "running";
  task.updatedAt = nowIso();
  taskManager.touch(task);

  const started = Date.now();
  const touchProgress = (file?: PlannedFile, bytes = 0): void => {
    if (file) {
      task.progress.currentItem = file.sourcePath;
    }
    task.progress.bytesTransferred += bytes;
    task.progress.percent =
      task.progress.totalBytes > 0
        ? clampPercent((task.progress.bytesTransferred / task.progress.totalBytes) * 100)
        : 100;
    const elapsed = Math.max((Date.now() - started) / 1000, 0.1);
    task.progress.speedBytesPerSec = task.progress.bytesTransferred / elapsed;
    const remaining = task.progress.totalBytes - task.progress.bytesTransferred;
    task.progress.etaSeconds =
      task.progress.speedBytesPerSec > 0 ? Math.ceil(remaining / task.progress.speedBytesPerSec) : null;
    task.updatedAt = nowIso();
    taskManager.touch(task);
  };

  // ---------- Execution ----------
  for (const item of items) {
    if (taskManager.isCancelled(task.id)) {
      finish("cancelled", items.flatMap((entry) => entry.errors));
      return;
    }
    if (!item.ok) {
      continue;
    }

    try {
      if (item.sameStorage) {
        if (mode === "copy") {
          await item.source.driver.copy(item.source.storage, item.source.path, item.destinationDir);
        } else {
          await item.source.driver.move(item.source.storage, item.source.path, item.destinationDir);
        }
        task.progress.itemsCompleted += 1;
        touchProgress(undefined);
        continue;
      }

      // Create the destination folders first so empty folders are preserved.
      for (const folder of item.folders) {
        await destination.driver.mkdir(destination.storage, folder);
      }

      for (const file of item.files) {
        if (taskManager.isCancelled(task.id)) {
          finish("cancelled", items.flatMap((entry) => entry.errors));
          return;
        }
        try {
          const data = await item.source.driver.download(item.source.storage, file.sourcePath);
          await destination.driver.upload(destination.storage, file.destinationDir, [{ filename: file.name, data }]);

          // For moves the source is only deleted after the destination write is verified.
          if (mode === "move") {
            const listing = await destination.driver.list(destination.storage, file.destinationDir).catch(() => [] as FileSystemEntry[]);
            const written = listing.find((entry) => entry.name === file.name);
            if (!written || (written.sizeBytes !== null && written.sizeBytes !== data.length)) {
              item.ok = false;
              item.errors.push(`${file.sourcePath}: destination write could not be verified; source kept`);
              continue;
            }
          }

          task.progress.itemsCompleted += 1;
          touchProgress(file, data.length);
        } catch (error) {
          item.ok = false;
          item.errors.push(`${file.sourcePath}: ${describeError(error)}`);
        }
      }
    } catch (error) {
      item.ok = false;
      item.errors.push(`${item.name}: ${describeError(error)}`);
    }
  }

  // Moves: delete each cross-storage source item only when all of its files transferred and
  // verified. Same-storage moves already happened in the execution loop above.
  if (mode === "move" && !taskManager.isCancelled(task.id)) {
    for (const item of items) {
      if (!item.ok || item.errors.length > 0 || item.sameStorage) {
        continue;
      }
      try {
        await item.source.driver.remove(item.source.storage, item.source.path);
      } catch (error) {
        item.ok = false;
        item.errors.push(`${item.name}: source cleanup failed: ${describeError(error)}`);
      }
    }
  }

  const errors = items.flatMap((item) => item.errors);
  finish(errors.length > 0 ? "failed" : "completed", errors);
};
