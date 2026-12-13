import clsx from "clsx";
import type { StorageConfig } from "@mfm/shared";
import { resolveAccentColor } from "../../lib/accent";
import { formatBytes, formatPercent } from "../../lib/format";
import { PinIcon, StorageIcon } from "../icons/AppIcons";

interface SidebarProps {
  storages: StorageConfig[];
  activeStorageId: string;
  onNavigate: (storageId: string, path: string) => void;
  onAddStorage: () => void;
  onEditStorage: (storage: StorageConfig) => void;
  onDeleteStorage: (storage: StorageConfig) => void;
  onMoveStorage: (storage: StorageConfig, direction: "up" | "down") => void;
  onRemovePin: (storageId: string, pinId: string, label: string) => void;
  onRenamePin: (storageId: string, path: string, currentLabel: string) => void;
}

const usageStateClass = (percent: number | null): string => {
  if (percent === null) return "bg-slate-300";
  if (percent >= 92) return "bg-rose-500";
  if (percent >= 80) return "bg-amber-500";
  return "bg-emerald-500";
};

export const Sidebar = ({
  storages,
  activeStorageId,
  onNavigate,
  onAddStorage,
  onEditStorage,
  onDeleteStorage,
  onMoveStorage,
  onRemovePin,
  onRenamePin
}: SidebarProps): JSX.Element => (
  <aside className="ui-panel ui-border w-80 overflow-auto border-r p-3">
    {storages.length === 0 ? (
      <div className="ui-panel ui-border rounded-2xl border border-dashed p-4 text-center">
        <p className="mb-2 text-sm font-semibold">No storages yet</p>
        <p className="ui-muted mb-3 text-xs">Add your first storage to start browsing files.</p>
        <button className="ui-border rounded-lg border bg-black/5 px-3 py-2 text-sm" onClick={onAddStorage}>
          Add Storage
        </button>
      </div>
    ) : null}
    {storages.map((storage, index) => {
      const active = storage.id === activeStorageId;
      const accent = resolveAccentColor(storage.accentColor);
      return (
        <section
          key={storage.id}
          className={clsx(
            "mb-3 rounded-2xl border p-3",
            active ? "ui-border ui-panel" : "ui-border bg-black/5"
          )}
        >
          <header className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: accent }} />
              <StorageIcon className="h-4 w-4" />
              <strong>{storage.name}</strong>
              <span className="rounded bg-black/10 px-2 py-0.5 text-xs">{storage.provider}</span>
            </div>
            <span className={clsx("text-xs", storage.online ? "text-emerald-700" : "text-rose-700")}>
              {storage.online ? "Online" : "Offline"}
            </span>
          </header>

          <div className="mb-2 flex justify-end gap-2">
            <button
              className="ui-border rounded border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-60"
              onClick={() => onMoveStorage(storage, "up")}
              disabled={index === 0}
              title="Move up"
            >
              ↑
            </button>
            <button
              className="ui-border rounded border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-60"
              onClick={() => onMoveStorage(storage, "down")}
              disabled={index === storages.length - 1}
              title="Move down"
            >
              ↓
            </button>
            <button
              className="ui-border rounded border px-2 py-1 text-xs"
              onClick={() => onEditStorage(storage)}
            >
              Edit
            </button>
            <button
              className="rounded border border-rose-500/60 bg-rose-500/10 px-2 py-1 text-xs text-rose-500"
              onClick={() => onDeleteStorage(storage)}
            >
              Delete
            </button>
          </div>

          <div className="mb-3 rounded-xl bg-black/10 p-2 text-xs">
            <div className="mb-1 flex justify-between">
              <span>Used {formatBytes(storage.usage.usedBytes)}</span>
              <span>Total {formatBytes(storage.usage.totalBytes)}</span>
            </div>
            <div className="h-2 rounded-full bg-black/15">
              <div
                className={clsx("h-2 rounded-full", usageStateClass(storage.usage.usedPercent))}
                style={{ width: `${Math.min(storage.usage.usedPercent ?? 0, 100)}%` }}
              />
            </div>
            <div className="mt-1 flex justify-between">
              <span>Free {formatBytes(storage.usage.freeBytes)}</span>
              <span>{formatPercent(storage.usage.usedPercent)}</span>
            </div>
          </div>

          <div className="ui-muted mb-2 text-xs font-semibold uppercase">Root & External Drives</div>
          <button
            className="ui-row-hover mb-2 block w-full rounded-lg bg-black/5 px-2 py-1 text-left text-sm"
            onClick={() => onNavigate(storage.id, "/")}
          >
            Root /
          </button>
          {storage.externalMounts.map((mount) => (
            <button
              key={mount.id}
              className="ui-border ui-row-hover mb-2 block w-full rounded-lg border p-2 text-left text-xs"
              onClick={() => onNavigate(storage.id, mount.mountPath)}
            >
              <div className="font-semibold">{mount.label}</div>
              <div className="ui-muted">{mount.mountPath}</div>
              <div className="mt-1 flex justify-between">
                <span>Used {formatBytes(mount.usedBytes)}</span>
                <span>Free {formatBytes(mount.freeBytes)}</span>
              </div>
              <div className="h-1.5 rounded-full bg-black/15">
                <div
                  className={clsx("h-1.5 rounded-full", usageStateClass(mount.usedPercent))}
                  style={{ width: `${Math.min(mount.usedPercent ?? 0, 100)}%` }}
                />
              </div>
            </button>
          ))}

          <div className="ui-muted mb-2 mt-4 flex items-center gap-2 text-xs font-semibold uppercase">
            <PinIcon className="h-3.5 w-3.5" /> Pinned Folders
          </div>
          {storage.pinnedFolders.length === 0 ? <p className="ui-muted text-xs">No pinned folders</p> : null}
          {storage.pinnedFolders.map((pin) => (
            <div key={pin.id} className="mb-1 flex items-center gap-1">
              <button
                className="ui-row-hover block min-w-0 flex-1 truncate rounded-lg bg-black/5 px-2 py-1 text-left text-sm"
                onClick={() => onNavigate(storage.id, pin.path)}
                title={pin.path}
              >
                {pin.label}
              </button>
              <button
                className="ui-border rounded border px-2 py-1 text-xs"
                onClick={() => onRenamePin(storage.id, pin.path, pin.label)}
                title="Rename pin"
              >
                Rename
              </button>
              <button
                className="rounded border border-rose-500/60 bg-rose-500/10 px-2 py-1 text-xs text-rose-500"
                onClick={() => onRemovePin(storage.id, pin.id, pin.label)}
                title="Remove pin"
              >
                x
              </button>
            </div>
          ))}
        </section>
      );
    })}
  </aside>
);
