import { EventEmitter } from "node:events";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { nanoid } from "nanoid";
import type { TaskItem, TaskStatus, TaskType } from "@mfm/shared";
import type { PersistedState } from "../types.js";
import { clampPercent, nowIso } from "../utils/format.js";

interface FileUnit {
  source: string;
  destination: string;
  size: number;
}

const gatherFiles = async (source: string, destination: string): Promise<FileUnit[]> => {
  const st = await stat(source);
  if (!st.isDirectory()) {
    return [{ source, destination, size: st.size }];
  }

  const entries = await readdir(source, { withFileTypes: true });
  const files: FileUnit[] = [];
  for (const entry of entries) {
    const childSource = join(source, entry.name);
    const childDest = join(destination, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await gatherFiles(childSource, childDest)));
    } else {
      const childStat = await stat(childSource);
      files.push({ source: childSource, destination: childDest, size: childStat.size });
    }
  }
  return files;
};

export class TaskManager {
  private readonly events = new EventEmitter();
  private readonly cancelled = new Set<string>();

  constructor(private readonly state: PersistedState) {
    // Folder size scans run in the background and are not user tasks. Drop any saved from earlier versions.
    this.state.tasks = this.state.tasks.filter((task) => task.type !== "folder-size-scan");
  }

  onEvent(listener: (task: TaskItem, kind: "created" | "updated" | "removed") => void): () => void {
    const created = (task: TaskItem) => listener(task, "created");
    const updated = (task: TaskItem) => listener(task, "updated");
    const removed = (task: TaskItem) => listener(task, "removed");

    this.events.on("created", created);
    this.events.on("updated", updated);
    this.events.on("removed", removed);

    return () => {
      this.events.off("created", created);
      this.events.off("updated", updated);
      this.events.off("removed", removed);
    };
  }

  getTasks(): TaskItem[] {
    return this.state.tasks;
  }

  createTask(type: TaskType, title: string, sourcePath?: string, destinationPath?: string): TaskItem {
    const task: TaskItem = {
      id: nanoid(),
      type,
      title,
      status: "queued",
      sourcePath,
      destinationPath,
      progress: {
        percent: 0,
        bytesTransferred: 0,
        totalBytes: 0,
        itemsCompleted: 0,
        totalItems: 0,
        speedBytesPerSec: 0,
        etaSeconds: null
      },
      createdAt: nowIso(),
      updatedAt: nowIso()
    };

    this.state.tasks.unshift(task);
    this.events.emit("created", task);
    return task;
  }

  cancel(taskId: string): void {
    const task = this.state.tasks.find((t) => t.id === taskId);
    if (!task || (task.status !== "queued" && task.status !== "running" && task.status !== "paused")) {
      return;
    }
    this.cancelled.add(taskId);
    this.updateStatus(taskId, "cancelled");
  }

  // Exposed so long-running transfers outside this class (cross-storage copy) can honor
  // cancellations between files.
  isCancelled(taskId: string): boolean {
    return this.cancelled.has(taskId);
  }

  retry(taskId: string): TaskItem | null {
    const task = this.state.tasks.find((t) => t.id === taskId);
    if (!task) {
      return null;
    }
    // Otherwise the run loop would see the stale cancelled flag and cancel again immediately.
    this.cancelled.delete(taskId);
    task.status = "queued";
    task.errorLog = undefined;
    task.progress.percent = 0;
    task.progress.bytesTransferred = 0;
    task.progress.itemsCompleted = 0;
    task.updatedAt = nowIso();
    this.events.emit("updated", task);
    return task;
  }

  remove(taskId: string): TaskItem | null {
    const index = this.state.tasks.findIndex((t) => t.id === taskId);
    if (index === -1) {
      return null;
    }
    const [removed] = this.state.tasks.splice(index, 1);
    this.cancelled.delete(taskId);
    this.events.emit("removed", removed);
    return removed;
  }

  clearCompleted(): void {
    const removed = this.state.tasks.filter((t) => t.status === "completed" || t.status === "cancelled");
    this.state.tasks = this.state.tasks.filter((t) => t.status !== "completed" && t.status !== "cancelled");
    for (const task of removed) {
      this.cancelled.delete(task.id);
      this.events.emit("removed", task);
    }
  }

  touch(task: TaskItem): void {
    task.updatedAt = nowIso();
    this.events.emit("updated", task);
  }

  private updateStatus(taskId: string, status: TaskStatus): void {
    const task = this.state.tasks.find((t) => t.id === taskId);
    if (!task) {
      return;
    }
    task.status = status;
    task.updatedAt = nowIso();
    this.events.emit("updated", task);
  }

  async runCopyTask(task: TaskItem, source: string, destination: string): Promise<void> {
    // The task may have been cancelled while queued; it must not start in that case.
    if (this.cancelled.has(task.id)) {
      task.status = "cancelled";
      this.events.emit("updated", task);
      return;
    }

    const files = await gatherFiles(source, destination);
    task.progress.totalItems = files.length;
    task.progress.totalBytes = files.reduce((acc, item) => acc + item.size, 0);
    task.status = "running";
    task.updatedAt = nowIso();
    this.events.emit("updated", task);

    const started = Date.now();

    try {
      for (const file of files) {
        if (this.cancelled.has(task.id)) {
          task.status = "cancelled";
          this.events.emit("updated", task);
          return;
        }

        await mkdir(dirname(file.destination), { recursive: true });
        await pipeline(createReadStream(file.source), createWriteStream(file.destination));

        task.progress.itemsCompleted += 1;
        task.progress.bytesTransferred += file.size;
        task.progress.currentItem = file.source;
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
        this.events.emit("updated", task);
      }

      task.status = "completed";
      task.progress.percent = 100;
      task.progress.etaSeconds = 0;
      task.updatedAt = nowIso();
      this.events.emit("updated", task);
    } catch (error) {
      task.status = "failed";
      task.errorLog = error instanceof Error ? error.message : String(error);
      task.updatedAt = nowIso();
      this.events.emit("updated", task);
      throw error;
    }
  }
}
