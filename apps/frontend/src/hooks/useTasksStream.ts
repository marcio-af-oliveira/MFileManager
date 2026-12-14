import { useEffect, useRef } from "react";
import type { TaskItem } from "@mfm/shared";

export interface FolderSizeEvent {
  storageId: string;
  path: string;
  sizeBytes: number | null;
  unavailable: boolean;
}

interface UseTaskStreamInput {
  enabled: boolean;
  onSnapshot: (tasks: TaskItem[]) => void;
  onUpdate: (task: TaskItem) => void;
  onRemove: (taskId: string) => void;
  onFolderSize: (event: FolderSizeEvent) => void;
}

export const useTasksStream = ({ enabled, onSnapshot, onUpdate, onRemove, onFolderSize }: UseTaskStreamInput): void => {
  const onSnapshotRef = useRef(onSnapshot);
  const onUpdateRef = useRef(onUpdate);
  const onRemoveRef = useRef(onRemove);
  const onFolderSizeRef = useRef(onFolderSize);

  useEffect(() => {
    onSnapshotRef.current = onSnapshot;
  }, [onSnapshot]);

  useEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  useEffect(() => {
    onRemoveRef.current = onRemove;
  }, [onRemove]);

  useEffect(() => {
    onFolderSizeRef.current = onFolderSize;
  }, [onFolderSize]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const source = new EventSource("/api/tasks/stream");
    source.onmessage = (event) => {
      const payload = JSON.parse(event.data) as {
        type: string;
        tasks?: TaskItem[];
        task?: TaskItem;
        storageId?: string;
        path?: string;
        sizeBytes?: number | null;
        unavailable?: boolean;
      };
      if (payload.type === "snapshot" && payload.tasks) {
        onSnapshotRef.current(payload.tasks);
      }
      if ((payload.type === "task-created" || payload.type === "task-updated") && payload.task) {
        onUpdateRef.current(payload.task);
      }
      if (payload.type === "task-removed" && payload.task) {
        onRemoveRef.current(payload.task.id);
      }
      if (payload.type === "folder-size" && payload.storageId && payload.path) {
        onFolderSizeRef.current({
          storageId: payload.storageId,
          path: payload.path,
          sizeBytes: payload.sizeBytes ?? null,
          unavailable: Boolean(payload.unavailable)
        });
      }
    };

    return () => source.close();
  }, [enabled]);
};
