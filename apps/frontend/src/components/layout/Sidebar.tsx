import clsx from "clsx";
import type { StorageConfig } from "@mfm/shared";
import { accentClassMap } from "../../lib/accent";
import { formatBytes, formatPercent } from "../../lib/format";
import { PinIcon, StorageIcon } from "../icons/AppIcons";

interface SidebarProps {
  storages: StorageConfig[];
  activeStorageId: string;
  onNavigate: (storageId: string, path: string) => void;
}

const usageStateClass = (percent: number | null): string => {
  if (percent === null) return "bg-slate-300";
  if (percent >= 92) return "bg-rose-500";
  if (percent >= 80) return "bg-amber-500";
  return "bg-emerald-500";
};

export const Sidebar = ({ storages, activeStorageId, onNavigate }: SidebarProps): JSX.Element => (
  <aside className="w-80 overflow-auto border-r border-[#e0c8aa] bg-[#f7efdf] p-3">
    {storages.map((storage) => {
      const active = storage.id === activeStorageId;
      const accent = accentClassMap[storage.accentColor];
      return (
        <section
          key={storage.id}
          className={clsx(
            "mb-3 rounded-2xl border p-3",
            active ? "border-[#c89f71] bg-panel" : "border-[#e7d8c6] bg-[#fbf5eb]"
          )}
        >
          <header className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className={clsx("h-3 w-3 rounded-full", accent)} />
              <StorageIcon className="h-4 w-4" />
              <strong>{storage.name}</strong>
              <span className="rounded bg-[#eadcc8] px-2 py-0.5 text-xs">{storage.provider}</span>
            </div>
            <span className={clsx("text-xs", storage.online ? "text-emerald-700" : "text-rose-700")}>
              {storage.online ? "Online" : "Offline"}
            </span>
          </header>

          <div className="mb-3 rounded-xl bg-[#f1e4d3] p-2 text-xs">
            <div className="mb-1 flex justify-between">
              <span>Used {formatBytes(storage.usage.usedBytes)}</span>
              <span>Total {formatBytes(storage.usage.totalBytes)}</span>
            </div>
            <div className="h-2 rounded-full bg-[#dec4a2]">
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

          <div className="mb-2 text-xs font-semibold uppercase text-muted">Root & External Drives</div>
          <button
            className="mb-2 block w-full rounded-lg bg-[#efe2d1] px-2 py-1 text-left text-sm hover:bg-[#e6d4bc]"
            onClick={() => onNavigate(storage.id, "/")}
          >
            Root /
          </button>
          {storage.externalMounts.map((mount) => (
            <button
              key={mount.id}
              className="mb-2 block w-full rounded-lg border border-[#dfc8a9] p-2 text-left text-xs hover:bg-[#f7ebdc]"
              onClick={() => onNavigate(storage.id, mount.mountPath)}
            >
              <div className="font-semibold">{mount.label}</div>
              <div className="text-muted">{mount.mountPath}</div>
              <div className="mt-1 flex justify-between">
                <span>Used {formatBytes(mount.usedBytes)}</span>
                <span>Free {formatBytes(mount.freeBytes)}</span>
              </div>
              <div className="h-1.5 rounded-full bg-[#e5ccad]">
                <div
                  className={clsx("h-1.5 rounded-full", usageStateClass(mount.usedPercent))}
                  style={{ width: `${Math.min(mount.usedPercent ?? 0, 100)}%` }}
                />
              </div>
            </button>
          ))}

          <div className="mb-2 mt-4 flex items-center gap-2 text-xs font-semibold uppercase text-muted">
            <PinIcon className="h-3.5 w-3.5" /> Pinned Folders
          </div>
          {storage.pinnedFolders.length === 0 ? <p className="text-xs text-muted">No pinned folders</p> : null}
          {storage.pinnedFolders.map((pin) => (
            <button
              key={pin.id}
              className="mb-1 block w-full rounded-lg bg-[#efe2d1] px-2 py-1 text-left text-sm hover:bg-[#e6d4bc]"
              onClick={() => onNavigate(storage.id, pin.path)}
            >
              {pin.label}
            </button>
          ))}
        </section>
      );
    })}
  </aside>
);
