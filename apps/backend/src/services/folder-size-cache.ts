import { EventEmitter } from "node:events";
import type { PersistedState } from "../types.js";
import { nowIso } from "../utils/format.js";

const cacheKey = (storageId: string, path: string): string => `${storageId}:${path}`;

export interface FolderSizeUpdate {
  storageId: string;
  path: string;
  sizeBytes: number | null;
  unavailable: boolean;
}

export class FolderSizeCache {
  private readonly events = new EventEmitter();

  constructor(private readonly state: PersistedState) {}

  // Background scan results are published here and forwarded to the browser over the tasks stream.
  onUpdate(listener: (update: FolderSizeUpdate) => void): () => void {
    this.events.on("update", listener);
    return () => this.events.off("update", listener);
  }

  publish(update: FolderSizeUpdate): void {
    this.events.emit("update", update);
  }

  get(storageId: string, path: string): number | null {
    return this.state.folderSizeCache[cacheKey(storageId, path)]?.size ?? null;
  }

  set(storageId: string, path: string, size: number): void {
    this.state.folderSizeCache[cacheKey(storageId, path)] = { size, updatedAt: nowIso() };
  }

  invalidate(storageId: string, pathPrefix: string): void {
    for (const key of Object.keys(this.state.folderSizeCache)) {
      const [sid, p] = key.split(":");
      if (sid === storageId && p.startsWith(pathPrefix)) {
        delete this.state.folderSizeCache[key];
      }
    }
  }
}
