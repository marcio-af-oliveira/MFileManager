import type { StorageConfig, TaskItem } from "@mfm/shared";
import { formatBytes } from "../../lib/format";
import { AccentContour } from "../ui/AccentContour";
import { TrashIcon } from "../icons/AppIcons";

interface TasksZoneProps {
  open: boolean;
  tasks: TaskItem[];
  storages: StorageConfig[];
  onClose: () => void;
  onCancel: (taskId: string) => void;
  onRetry: (taskId: string) => void;
  onDelete: (taskId: string) => void;
  onClearCompleted: () => void;
}

export const TasksZone = ({ open, tasks, storages, onClose, onCancel, onRetry, onDelete, onClearCompleted }: TasksZoneProps): JSX.Element | null => {
  if (!open) {
    return null;
  }

  return (
    <aside className="ui-panel ui-border fixed inset-x-2 top-20 z-30 h-[78vh] w-auto animate-rise rounded-2xl border p-3 shadow-pop md:inset-x-auto md:right-4 md:top-24 md:h-[75vh] md:w-[420px]">
      <header className="mb-2 flex items-center justify-between">
        <h3 className="font-display text-lg">Tasks Zone</h3>
        <div className="flex gap-2">
          <button className="btn btn-secondary btn-sm" onClick={onClearCompleted}>
            Clear Completed
          </button>
          <button className="btn btn-secondary btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </header>
      <div className="h-[calc(100%-50px)] space-y-2 overflow-auto overscroll-contain">
        {tasks.map((task) => (
          <AccentContour
            as="article"
            key={task.id}
            accentColor={storages.find((storage) => storage.id === task.storageId)?.accentColor}
            className="rounded-xl border ui-fill p-2 text-sm"
          >
            <div className="mb-1 flex items-center justify-between">
              <strong>{task.title}</strong>
              <span className="rounded ui-fill-strong px-2 py-0.5 text-xs">{task.status}</span>
            </div>
            <p className="ui-muted mb-1 text-xs">
              {task.sourcePath ?? "-"}{" -> "}{task.destinationPath ?? "-"}
            </p>
            <div className="mb-1 h-2 rounded-full ui-fill-strong">
              <div
                className="h-2 rounded-full bg-success"
                style={{ width: `${Math.min(task.progress.percent, 100)}%` }}
              />
            </div>
            <div className="ui-muted grid grid-cols-2 gap-1 text-xs">
              <span>{task.progress.percent.toFixed(1)}%</span>
              <span>
                {formatBytes(task.progress.bytesTransferred)} / {formatBytes(task.progress.totalBytes)}
              </span>
              <span>
                {task.progress.itemsCompleted} / {task.progress.totalItems} items
              </span>
              <span>{formatBytes(task.progress.speedBytesPerSec)}/s</span>
            </div>
            {task.status === "running" ? (
              <div className="ui-muted mt-1 space-y-0.5 text-xs">
                {task.progress.currentItem ? (
                  <p className="truncate" title={task.progress.currentItem}>
                    → {task.progress.currentItem}
                  </p>
                ) : null}
                {task.progress.etaSeconds !== null ? <p>ETA {task.progress.etaSeconds}s</p> : null}
              </div>
            ) : null}
            <div className="mt-1 flex gap-2">
              {task.status === "queued" || task.status === "running" ? (
                <button className="btn btn-secondary btn-sm" onClick={() => onCancel(task.id)}>
                  Cancel
                </button>
              ) : null}
              {task.status === "failed" || task.status === "cancelled" ? (
                <button className="btn btn-secondary btn-sm" onClick={() => onRetry(task.id)}>
                  Retry
                </button>
              ) : null}
              {task.status === "completed" || task.status === "cancelled" ? (
                <button
                  className="btn btn-icon btn-sm text-danger"
                  onClick={() => onDelete(task.id)}
                  title="Delete task"
                  aria-label={`Delete task ${task.title}`}
                >
                  <TrashIcon className="h-4 w-4" />
                </button>
              ) : null}
            </div>
          </AccentContour>
        ))}
        {tasks.length === 0 ? <p className="ui-muted text-sm">No tasks yet.</p> : null}
      </div>
    </aside>
  );
};
