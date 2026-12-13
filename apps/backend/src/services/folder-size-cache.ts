import type { PersistedState } from "../types.js";
import { nowIso } from "../utils/format.js";

const cacheKey = (storageId: string, path: string): string => `${storageId}:${path}`;

export class FolderSizeCache {
  constructor(private readonly state: PersistedState) {}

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
