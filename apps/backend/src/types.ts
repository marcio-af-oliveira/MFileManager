import type { StorageConfig, TaskItem } from "@mfm/shared";

export interface PersistedState {
  storages: StorageConfig[];
  tasks: TaskItem[];
  folderSizeCache: Record<string, { size: number; updatedAt: string }>;
}
