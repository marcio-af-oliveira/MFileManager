import clsx from "clsx";
import type { StorageConfig, StorageUsage } from "@mfm/shared";
import { formatBytes, formatPercent } from "../../lib/format";
import { AccentContour } from "../ui/AccentContour";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CloseIcon,
  PencilIcon,
  PinIcon,
  StorageIcon,
  TrashIcon
} from "../icons/AppIcons";

interface SidebarProps {
  storages: StorageConfig[];
  activeStorageId: string;
  onNavigate: (storageId: string, path: string) => void;
  onOpenInNewTab: (storageId: string, path: string) => void;
  onAddStorage: () => void;
  onEditStorage: (storage: StorageConfig) => void;
  onDeleteStorage: (storage: StorageConfig) => void;
  onMoveStorage: (storage: StorageConfig, direction: "up" | "down") => void;
  onRemovePin: (storageId: string, pinId: string, label: string) => void;
  onRenamePin: (storageId: string, path: string, currentLabel: string) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const usageStateClass = (percent: number | null): string => {
  if (percent === null) return "bg-border-strong";
  if (percent >= 92) return "bg-danger";
  if (percent >= 80) return "bg-warning";
  return "bg-success";
};

const storageStatusLabels: Record<StorageConfig["status"], string> = {
  working: "Online",
  error: "Error",
  disabled: "Disabled",
  unchecked: "Not checked"
};

// One row per filesystem. Usage is shown only when the drive reports it, so no empty bar appears.
const DriveRow = ({
  label,
  subtitle,
  usage,
  tag,
  title,
  active = false,
  accentColor,
  onClick
}: {
  label: string;
  subtitle: string;
  usage: StorageUsage;
  tag?: string;
  title: string;
  active?: boolean;
  accentColor: string;
  onClick: () => void;
}): JSX.Element => {
  const hasUsage = usage.totalBytes !== null && usage.usedPercent !== null;
  return (
    <AccentContour
      as="button"
      accentColor={accentColor}
      active={active}
      className="mb-0.5 block w-full rounded-md border px-1.5 py-0.5 text-left text-[12px]"
      onClick={onClick}
      title={title}
    >
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate font-semibold">{label}</span>
            {tag ? <span className="shrink-0 rounded ui-fill-strong px-1 text-[11px]">{tag}</span> : null}
          </div>
          <div className="ui-muted truncate text-[12px]">{subtitle}</div>
        </div>
        {hasUsage ? (
          <div className="shrink-0 text-right leading-tight">
            <div className="tabular-nums">{formatPercent(usage.usedPercent)}</div>
            <div className="ui-muted whitespace-nowrap text-[12px]">
              {formatBytes(usage.freeBytes)} free of {formatBytes(usage.totalBytes)}
            </div>
          </div>
        ) : null}
      </div>
      {hasUsage ? (
        <div className="mt-0.5 h-0.5 rounded-full ui-fill-strong" title={`Used ${formatBytes(usage.usedBytes)} of ${formatBytes(usage.totalBytes)}`}>
          <div
            className={clsx("h-0.5 rounded-full", usageStateClass(usage.usedPercent))}
            style={{ width: `${Math.min(usage.usedPercent ?? 0, 100)}%` }}
          />
        </div>
      ) : null}
    </AccentContour>
  );
};

export const Sidebar = ({
  storages,
  activeStorageId,
  onNavigate,
  onOpenInNewTab,
  onAddStorage,
  onEditStorage,
  onDeleteStorage,
  onMoveStorage,
  onRemovePin,
  onRenamePin,
  mobileOpen,
  onCloseMobile
}: SidebarProps): JSX.Element => (
  <aside
    className={clsx(
      "ui-panel ui-border max-h-[45dvh] w-full overflow-auto overscroll-contain border-b p-1.5 md:block md:max-h-none md:w-72 md:border-b-0 md:border-r",
      mobileOpen ? "block" : "hidden"
    )}
  >
    <div className="mb-1.5 flex items-center justify-between gap-1">
      <h2 className="text-sm font-semibold">Storages</h2>
      <div className="flex items-center gap-1">
        <button className="btn btn-primary btn-sm" onClick={onAddStorage}>
          Add Storage
        </button>
        <button
          className="btn btn-icon btn-sm md:hidden"
          onClick={onCloseMobile}
          aria-label="Close storages panel"
          title="Close"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>
    </div>

    {storages.length === 0 ? (
      <div className="ui-panel ui-border rounded-2xl border border-dashed p-4 text-center">
        <p className="mb-2 text-sm font-semibold">No storages yet</p>
        <p className="ui-muted mb-3 text-xs">Add your first storage to start browsing files.</p>
        <button className="btn btn-primary" onClick={onAddStorage}>
          Add Storage
        </button>
      </div>
    ) : null}
    {storages.map((storage) => {
      const active = storage.id === activeStorageId;
      const isConfigManaged = storage.managedBy === "config";
      const systemDrive = storage.externalMounts.find((mount) => mount.isSystem);
      const subMounts = storage.externalMounts.filter((mount) => mount.isSubMount);
      const externalDrives = storage.externalMounts
        .filter((mount) => !mount.isSystem && !mount.isSubMount)
        .sort((a, b) => a.label.localeCompare(b.label));
      return (
        <AccentContour
          as="section"
          key={storage.id}
          accentColor={storage.accentColor}
          active={active}
          className={clsx("mb-1.5 rounded-lg border p-1.5", !active && "ui-fill")}
        >
          <header className="flex items-center gap-1">
            <span
              className={clsx(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                storage.status === "working" ? "bg-success" : storage.status === "error" ? "bg-danger" : "bg-border-strong"
              )}
              title={storageStatusLabels[storage.status]}
            />
            <button
              className="min-w-0 flex-1 truncate text-left text-sm font-semibold hover:underline"
              onClick={() => onNavigate(storage.id, "/")}
              title={`Open ${storage.name}`}
            >
              {storage.name}
            </button>
            <span className="shrink-0 rounded ui-fill-strong px-1 text-[11px] uppercase">{storage.provider}</span>
            <span className="flex shrink-0 items-center gap-0.5">
              <button
                className="btn btn-icon h-6 w-6 min-w-0"
                onClick={() => onMoveStorage(storage, "up")}
                disabled={storages[0]?.id === storage.id}
                title="Move up"
                aria-label={`Move ${storage.name} up`}
              >
                <ArrowUpIcon className="h-3 w-3" />
              </button>
              <button
                className="btn btn-icon h-6 w-6 min-w-0"
                onClick={() => onMoveStorage(storage, "down")}
                disabled={storages[storages.length - 1]?.id === storage.id}
                title="Move down"
                aria-label={`Move ${storage.name} down`}
              >
                <ArrowDownIcon className="h-3 w-3" />
              </button>
              {isConfigManaged ? null : (
                <>
                  <button
                    className="btn btn-icon h-6 w-6 min-w-0"
                    onClick={() => onEditStorage(storage)}
                    title="Edit storage"
                    aria-label={`Edit ${storage.name}`}
                  >
                    <PencilIcon className="h-3 w-3" />
                  </button>
                  <button
                    className="btn btn-icon h-6 w-6 min-w-0 text-danger"
                    onClick={() => onDeleteStorage(storage)}
                    title="Delete storage"
                    aria-label={`Delete ${storage.name}`}
                  >
                    <TrashIcon className="h-3 w-3" />
                  </button>
                </>
              )}
            </span>
          </header>

          {storage.status === "error" && storage.statusMessage ? (
            <p className="mt-0.5 break-words text-[11px] text-danger">{storage.statusMessage}</p>
          ) : null}
          {isConfigManaged ? (
            <p className="ui-muted mt-0.5 text-[11px]" title="Edit storages.json to change this storage">
              Defined in storages config file
            </p>
          ) : null}

          <div className="mt-1">
            {systemDrive ? (
              <DriveRow
                label={systemDrive.label}
                subtitle={systemDrive.mountPath}
                usage={systemDrive}
                tag="System"
                active={active}
                accentColor={storage.accentColor}
                title="Open in a new tab"
                onClick={() => onOpenInNewTab(storage.id, "/")}
              />
            ) : (
              <DriveRow
                label="Root"
                subtitle={storage.rootPath}
                usage={storage.usage}
                active={active}
                accentColor={storage.accentColor}
                title="Open storage root"
                onClick={() => onNavigate(storage.id, "/")}
              />
            )}
          </div>
          {subMounts.length > 0 ? (
            <details className="mt-0.5 rounded-md ui-fill px-1.5 py-0.5 text-[12px]">
              <summary className="ui-muted cursor-pointer">Other mounts ({subMounts.length})</summary>
              <div className="mt-1">
                {subMounts.map((mount) => (
                  <DriveRow
                    key={mount.id}
                    label={mount.label}
                    subtitle={mount.mountPath}
                    usage={mount}
                    accentColor={storage.accentColor}
                    title="Open in a new tab"
                    onClick={() => onOpenInNewTab(storage.id, mount.mountPath)}
                  />
                ))}
              </div>
            </details>
          ) : null}
          {externalDrives.length > 0 ? (
            <details className="mt-0.5 rounded-md ui-fill px-1.5 py-0.5 text-[12px]" open>
              <summary className="ui-muted cursor-pointer">External drives ({externalDrives.length})</summary>
              <div className="mt-1">
                {externalDrives.map((mount) => (
                  <DriveRow
                    key={mount.id}
                    label={mount.label}
                    subtitle={mount.mountPath}
                    usage={mount}
                    accentColor={storage.accentColor}
                    title="Open in a new tab"
                    onClick={() => onOpenInNewTab(storage.id, mount.mountPath)}
                  />
                ))}
              </div>
            </details>
          ) : null}

          {storage.pinnedFolders.length > 0 ? (
            <div className="mt-1.5">
              <div className="ui-muted mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase">
                <PinIcon className="h-3 w-3" /> Pins
              </div>
              {storage.pinnedFolders.map((pin) => (
                <div key={pin.id} className="mb-0.5 flex items-center gap-0.5">
                  <button
                    className="ui-row-hover min-w-0 flex-1 truncate rounded-md ui-fill px-1.5 py-0.5 text-left text-[12px]"
                    onClick={() => onNavigate(storage.id, pin.path)}
                    title={pin.path}
                  >
                    {pin.label}
                  </button>
                  <button
                    className="btn btn-icon h-5 w-5 min-w-0"
                    onClick={() => onRenamePin(storage.id, pin.path, pin.label)}
                    title="Rename pin"
                    aria-label={`Rename pin ${pin.label}`}
                  >
                    <PencilIcon className="h-3 w-3" />
                  </button>
                  <button
                    className="btn btn-icon h-5 w-5 min-w-0"
                    onClick={() => onRemovePin(storage.id, pin.id, pin.label)}
                    title="Remove pin"
                    aria-label={`Remove pin ${pin.label}`}
                  >
                    <CloseIcon className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </AccentContour>
      );
    })}
  </aside>
);
