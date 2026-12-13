import type { FileSystemEntry } from "@mfm/shared";
import { formatBytes } from "../../lib/format";
import { FileIcon, FolderIcon, PinIcon } from "../icons/AppIcons";

interface ExplorerTableProps {
  entries: FileSystemEntry[];
  loading: boolean;
  selectedPath: string | null;
  onOpen: (entry: FileSystemEntry) => void;
  onSelect: (entry: FileSystemEntry) => void;
  onPinFolder: (entry: FileSystemEntry) => void;
  onDelete: (entry: FileSystemEntry) => void;
}

export const ExplorerTable = ({
  entries,
  loading,
  selectedPath,
  onOpen,
  onSelect,
  onPinFolder,
  onDelete
}: ExplorerTableProps): JSX.Element => (
  <div className="overflow-auto rounded-2xl border border-[#dcc6a8] bg-panel">
    <table className="w-full text-sm">
      <thead className="bg-[#f3e7d6] text-left text-xs uppercase text-muted">
        <tr>
          <th className="px-3 py-2">Name</th>
          <th className="px-3 py-2">Type</th>
          <th className="px-3 py-2">Size</th>
          <th className="px-3 py-2">Modified</th>
          <th className="px-3 py-2">Actions</th>
        </tr>
      </thead>
      <tbody>
        {loading ? (
          <tr>
            <td className="px-3 py-4 text-muted" colSpan={5}>
              Loading...
            </td>
          </tr>
        ) : null}

        {!loading && entries.length === 0 ? (
          <tr>
            <td className="px-3 py-4 text-muted" colSpan={5}>
              Empty folder
            </td>
          </tr>
        ) : null}

        {!loading
          ? entries.map((entry) => (
              <tr
                key={entry.path}
                className={selectedPath === entry.path ? "bg-[#f5ecde]" : "hover:bg-[#f9f2e7]"}
                onClick={() => onSelect(entry)}
              >
                <td className="px-3 py-2">
                  <button className="flex items-center gap-2" onDoubleClick={() => onOpen(entry)}>
                    {entry.type === "folder" ? (
                      <FolderIcon className="h-4 w-4" />
                    ) : (
                      <FileIcon className="h-4 w-4" />
                    )}
                    <span>{entry.name}</span>
                  </button>
                </td>
                <td className="px-3 py-2">{entry.type}</td>
                <td className="px-3 py-2">{entry.sizeBytes === null ? "Calculating..." : formatBytes(entry.sizeBytes)}</td>
                <td className="px-3 py-2">{entry.modifiedAt ? new Date(entry.modifiedAt).toLocaleString() : "-"}</td>
                <td className="px-3 py-2">
                  <div className="flex gap-2">
                    {entry.type === "folder" ? (
                      <button className="rounded border px-2 py-1 text-xs" onClick={() => onPinFolder(entry)}>
                        <PinIcon className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                    <button className="rounded border px-2 py-1 text-xs" onClick={() => onDelete(entry)}>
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
);
