import { useMemo, useState } from "react";
import type { FileSystemEntry } from "@mfm/shared";
import { formatBytes } from "../../lib/format";
import { FileIcon, FolderIcon, PinIcon } from "../icons/AppIcons";
import { ContextMenu } from "../ui/ContextMenu";

interface ExplorerTableProps {
  entries: FileSystemEntry[];
  loading: boolean;
  error?: string | null;
  selectedPaths: string[];
  activeActionsCount: number;
  actionsBusy: boolean;
  onRetry: () => void;
  onOpen: (entry: FileSystemEntry) => void;
  onSelect: (entry: FileSystemEntry, multi: boolean) => void;
  onPinFolder: (entry: FileSystemEntry) => void;
  onDelete: (entry: FileSystemEntry) => void;
  unavailableSizeKeys: Set<string>;
}

export const ExplorerTable = ({
  entries,
  loading,
  error,
  selectedPaths,
  activeActionsCount,
  actionsBusy,
  onRetry,
  onOpen,
  onSelect,
  onPinFolder,
  onDelete,
  unavailableSizeKeys
}: ExplorerTableProps): JSX.Element => {
  const [contextAnchor, setContextAnchor] = useState<{ x: number; y: number } | null>(null);
  const [contextEntry, setContextEntry] = useState<FileSystemEntry | null>(null);

  const contextActions = useMemo(() => {
    if (!contextEntry || actionsBusy) {
      return [];
    }

    const actions = [
      {
        id: "open",
        label: "Open",
        onClick: () => onOpen(contextEntry)
      },
      {
        id: "delete",
        label: "Delete",
        onClick: () => onDelete(contextEntry)
      }
    ];

    if (contextEntry.type === "folder") {
      actions.splice(1, 0, {
        id: "pin",
        label: "Pin folder",
        onClick: () => onPinFolder(contextEntry)
      });
    }

    return actions;
  }, [actionsBusy, contextEntry, onDelete, onOpen, onPinFolder]);

  return (
    <ContextMenu
      open={Boolean(contextAnchor && contextEntry && contextActions.length > 0)}
      anchor={contextAnchor}
      actions={contextActions}
      onClose={() => {
        setContextAnchor(null);
        setContextEntry(null);
      }}
    >
      <div className="ui-panel ui-border min-h-0 flex-1 overflow-auto overscroll-contain rounded-2xl border">
        <table className="min-w-[760px] w-full text-sm">
          <thead className="ui-surface ui-muted text-left text-xs uppercase">
            <tr>
              <th className="px-2 py-2 md:px-3">Name</th>
              <th className="px-2 py-2 md:px-3">Type</th>
              <th className="px-2 py-2 md:px-3">Size</th>
              <th className="px-2 py-2 md:px-3">Modified</th>
              <th className="px-2 py-2 md:px-3">
                <span className="inline-flex items-center gap-1">
                  Actions
                  {selectedPaths.length > 0 ? (
                    <span className="rounded-full bg-sky-500 px-2 py-0.5 text-[10px] font-semibold text-white">
                      {selectedPaths.length}
                    </span>
                  ) : null}
                  {activeActionsCount > 0 ? (
                    <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-semibold text-black">
                      #{activeActionsCount}
                    </span>
                  ) : null}
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td className="ui-muted px-3 py-4" colSpan={5}>
                  Loading...
                </td>
              </tr>
            ) : null}

            {!loading && error ? (
              <tr>
                <td className="px-3 py-4" colSpan={5}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-rose-500">{error}</span>
                    <button className="ui-border rounded border px-2 py-1 text-xs" onClick={onRetry}>
                      Retry
                    </button>
                  </div>
                </td>
              </tr>
            ) : null}

            {!loading && !error && entries.length === 0 ? (
              <tr>
                <td className="ui-muted px-3 py-4" colSpan={5}>
                  This folder is empty
                </td>
              </tr>
            ) : null}

            {!loading
              ? entries.map((entry) => (
                  <tr
                    key={entry.path}
                    className={selectedPaths.includes(entry.path) ? "bg-sky-200/30" : "ui-row-hover"}
                    onClick={(event) => onSelect(entry, event.ctrlKey || event.metaKey)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      onSelect(entry, false);
                      setContextEntry(entry);
                      setContextAnchor({ x: event.clientX, y: event.clientY });
                    }}
                  >
                    <td className="px-2 py-2 md:px-3">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedPaths.includes(entry.path)}
                          onChange={() => onSelect(entry, true)}
                          onClick={(event) => event.stopPropagation()}
                        />
                        <button className="flex items-center gap-2" onDoubleClick={() => onOpen(entry)}>
                          {entry.type === "folder" ? (
                            <FolderIcon className="h-4 w-4" />
                          ) : (
                            <FileIcon className="h-4 w-4" />
                          )}
                          <span>{entry.name}</span>
                        </button>
                      </div>
                    </td>
                    <td className="px-2 py-2 md:px-3">{entry.type}</td>
                    <td className="px-2 py-2 md:px-3">
                      {entry.sizeBytes !== null
                        ? formatBytes(entry.sizeBytes)
                        : unavailableSizeKeys.has(`${entry.storageId}:${entry.path}`)
                          ? "-"
                          : "Calculating..."}
                    </td>
                    <td className="px-2 py-2 md:px-3">{entry.modifiedAt ? new Date(entry.modifiedAt).toLocaleString() : "-"}</td>
                    <td className="px-2 py-2 md:px-3">
                      <div className="flex gap-2">
                        {entry.type === "folder" ? (
                          <button
                            className="ui-border rounded border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                            onClick={() => onPinFolder(entry)}
                            disabled={actionsBusy}
                          >
                            <PinIcon className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                        <button
                          className="ui-border rounded border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                          onClick={() => onDelete(entry)}
                          disabled={actionsBusy}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              : null}
          </tbody>
        </table>
      </div>
    </ContextMenu>
  );
};
