import { basename, join } from "node:path";
import type { FileSystemEntry, StorageConfig, TaskItem } from "@mfm/shared";
import { describeError } from "../drivers/driver-error.js";
import type { StorageDriver } from "../drivers/storage-driver.js";
import { clampPercent, nowIso } from "../utils/format.js";
import type { TaskManager } from "./task-manager.js";

export interface TransferEndpoint {
  storage: StorageConfig;
  driver: StorageDriver;
  path: string;
}

interface TransferFile {
  sourcePath: string;
  destinationDir: string;
  name: string;
  sizeBytes: number;
}

// copyBetweenStorages moves a single file or a folder tree from one storage to another
// through the backend: each file is downloaded into memory and uploaded to the destination.
// It is used whenever both sides cannot copy server-side (different providers or a remote
// storage involved); two local storages keep the streaming runCopyTask path in routes/fs.ts.
//
// Limitations: one file is buffered in memory at a time, and the size of a top-level single
// file is unknown until it is downloaded (progress then counts items only). Empty folders
// are preserved because every bundled driver's mkdir tolerates existing directories.
export const copyBetweenStorages = async (
  taskManager: TaskManager,
  task: TaskItem,
  source: TransferEndpoint,
  destination: TransferEndpoint
): Promise<void> => {
  if (taskManager.isCancelled(task.id)) {
    task.status = "cancelled";
    task.updatedAt = nowIso();
    taskManager.touch(task);
    return;
  }

  // A source that cannot be listed is treated as a single file; the download then surfaces
  // the precise error (for example PATH_NOT_FOUND) when the source does not really exist.
  let children: FileSystemEntry[] | null = null;
  try {
    children = await source.driver.list(source.storage, source.path);
  } catch {
    children = null;
  }

  const files: TransferFile[] = [];
  if (children) {
    const walk = async (sourceDir: string, destinationDir: string): Promise<void> => {
      const entries = await source.driver.list(source.storage, sourceDir);
      for (const entry of entries) {
        const childSource = join(sourceDir, entry.name);
        const childDestination = join(destinationDir, entry.name);
        if (entry.type === "folder") {
          await destination.driver.mkdir(destination.storage, childDestination);
          await walk(childSource, childDestination);
        } else {
          files.push({
            sourcePath: childSource,
            destinationDir,
            name: entry.name,
            sizeBytes: entry.sizeBytes ?? 0
          });
        }
      }
    };
    // Create the destination folder up front so an empty source folder still produces one.
    await destination.driver.mkdir(destination.storage, destination.path);
    await walk(source.path, destination.path);
  } else {
    files.push({
      sourcePath: source.path,
      destinationDir: destination.path,
      name: basename(source.path),
      sizeBytes: 0
    });
  }

  task.progress.totalItems = files.length;
  task.progress.totalBytes = files.reduce((acc, file) => acc + file.sizeBytes, 0);
  task.status = "running";
  task.updatedAt = nowIso();
  taskManager.touch(task);

  const started = Date.now();
  try {
    for (const file of files) {
      if (taskManager.isCancelled(task.id)) {
        task.status = "cancelled";
        task.updatedAt = nowIso();
        taskManager.touch(task);
        return;
      }

      const data = await source.driver.download(source.storage, file.sourcePath);
      await destination.driver.upload(destination.storage, file.destinationDir, [{ filename: file.name, data }]);

      task.progress.itemsCompleted += 1;
      task.progress.bytesTransferred += data.length;
      task.progress.currentItem = file.sourcePath;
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
    }

    task.status = "completed";
    task.progress.percent = 100;
    task.progress.etaSeconds = 0;
    task.updatedAt = nowIso();
    taskManager.touch(task);
  } catch (error) {
    task.status = "failed";
    task.errorLog = describeError(error);
    task.updatedAt = nowIso();
    taskManager.touch(task);
    throw error;
  }
};