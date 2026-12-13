import { useEffect, useRef } from "react";
import type { TaskItem } from "@mfm/shared";

interface UseTaskStreamInput {
  enabled: boolean;
  onSnapshot: (tasks: TaskItem[]) => void;
  onUpdate: (task: TaskItem) => void;
}

export const useTasksStream = ({ enabled, onSnapshot, onUpdate }: UseTaskStreamInput): void => {
  const onSnapshotRef = useRef(onSnapshot);
  const onUpdateRef = useRef(onUpdate);

  useEffect(() => {
    onSnapshotRef.current = onSnapshot;
  }, [onSnapshot]);

  useEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const source = new EventSource("/api/tasks/stream");
    source.onmessage = (event) => {
      const payload = JSON.parse(event.data) as { type: string; tasks?: TaskItem[]; task?: TaskItem };
      if (payload.type === "snapshot" && payload.tasks) {
        onSnapshotRef.current(payload.tasks);
      }
      if ((payload.type === "task-created" || payload.type === "task-updated") && payload.task) {
        onUpdateRef.current(payload.task);
      }
    };

    return () => source.close();
  }, [enabled]);
};
