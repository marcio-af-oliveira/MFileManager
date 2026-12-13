import type { TaskItem } from "@mfm/shared";
import { formatBytes } from "../../lib/format";

interface TasksZoneProps {
  open: boolean;
  tasks: TaskItem[];
  onClose: () => void;
  onCancel: (taskId: string) => void;
  onRetry: (taskId: string) => void;
  onClearCompleted: () => void;
}

export const TasksZone = ({ open, tasks, onClose, onCancel, onRetry, onClearCompleted }: TasksZoneProps): JSX.Element | null => {
  if (!open) {
    return null;
  }

  return (
    <aside className="fixed right-4 top-24 z-30 h-[75vh] w-[420px] animate-rise rounded-2xl border border-[#d8c3a6] bg-panel p-3 shadow-pop">
      <header className="mb-2 flex items-center justify-between">
        <h3 className="font-display text-lg">Tasks Zone</h3>
        <div className="flex gap-2">
          <button className="rounded border px-2 py-1 text-xs" onClick={onClearCompleted}>
            Clear Completed
          </button>
          <button className="rounded border px-2 py-1 text-xs" onClick={onClose}>
            Close
          </button>
        </div>
      </header>
      <div className="h-[calc(100%-50px)] space-y-2 overflow-auto">
        {tasks.map((task) => (
          <article key={task.id} className="rounded-xl border border-[#dfcaad] bg-[#fbf4e9] p-2 text-sm">
            <div className="mb-1 flex items-center justify-between">
              <strong>{task.title}</strong>
              <span className="rounded bg-[#ead9c2] px-2 py-0.5 text-xs">{task.status}</span>
            </div>
            <p className="mb-1 text-xs text-muted">
              {task.sourcePath ?? "-"}{" -> "}{task.destinationPath ?? "-"}
            </p>
            <div className="mb-1 h-2 rounded-full bg-[#dec7a8]">
              <div
                className="h-2 rounded-full bg-emerald-500"
                style={{ width: `${Math.min(task.progress.percent, 100)}%` }}
              />
            </div>
            <div className="grid grid-cols-2 gap-1 text-xs text-muted">
              <span>{task.progress.percent.toFixed(1)}%</span>
              <span>
                {formatBytes(task.progress.bytesTransferred)} / {formatBytes(task.progress.totalBytes)}
              </span>
              <span>
                {task.progress.itemsCompleted} / {task.progress.totalItems} items
              </span>
              <span>{formatBytes(task.progress.speedBytesPerSec)}/s</span>
            </div>
            <div className="mt-1 flex gap-2">
              {task.status === "running" ? (
                <button className="rounded border px-2 py-1 text-xs" onClick={() => onCancel(task.id)}>
                  Cancel
                </button>
              ) : null}
              {task.status === "failed" ? (
                <button className="rounded border px-2 py-1 text-xs" onClick={() => onRetry(task.id)}>
                  Retry
                </button>
              ) : null}
            </div>
          </article>
        ))}
        {tasks.length === 0 ? <p className="text-sm text-muted">No tasks yet.</p> : null}
      </div>
    </aside>
  );
};
