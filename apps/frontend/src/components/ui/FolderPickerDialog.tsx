import { useEffect, useState } from "react";
import type { FileSystemEntry, StorageConfig } from "@mfm/shared";
import { BaseModal } from "./BaseModal";
import { listEntries } from "../../lib/api";

interface FolderPickerDialogProps {
  open: boolean;
  title: string;
  confirmLabel: string;
  // Selectable destination storages. With more than one, a storage selector is shown.
  storages: StorageConfig[];
  initialStorageId: string;
  initialPath: string;
  // Optional line shown above the picker (for example the selected item count).
  description?: string;
  // When set, the dialog also asks for a name (used for new archive names).
  nameLabel?: string;
  initialName?: string;
  onClose: () => void;
  onConfirm: (destinationStorageId: string, destinationPath: string, name: string) => Promise<void>;
}

const parentOf = (path: string): string => {
  const normalized = path.replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? "/" : normalized.slice(0, index);
};

const splitSegments = (path: string): Array<{ label: string; path: string }> => {
  const segments: Array<{ label: string; path: string }> = [{ label: "/", path: "/" }];
  let current = "";
  for (const part of path.replace(/\/+$/, "").split("/")) {
    if (!part) {
      continue;
    }
    current = `${current}/${part}`;
    segments.push({ label: part, path: current });
  }
  return segments;
};

// Destination folder picker: choose a storage (when several are offered) and browse its folders
// with breadcrumbs and a folder list. The path is only changed by browsing — no manual input —
// so a destination always points at a folder that exists on the selected storage.
export const FolderPickerDialog = ({
  open,
  title,
  confirmLabel,
  storages,
  initialStorageId,
  initialPath,
  description,
  nameLabel,
  initialName,
  onClose,
  onConfirm
}: FolderPickerDialogProps): JSX.Element => {
  const [storageId, setStorageId] = useState(initialStorageId);
  const [path, setPath] = useState(initialPath || "/");
  const [name, setName] = useState(initialName ?? "");
  const [folders, setFolders] = useState<FileSystemEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const storage = storages.find((item) => item.id === storageId);

  useEffect(() => {
    if (!open) {
      return;
    }
    setStorageId(initialStorageId);
    setPath(initialPath || "/");
    setName(initialName ?? "");
    setError("");
    setSubmitting(false);
  }, [open, initialStorageId, initialPath, initialName]);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setBrowseError(null);
    listEntries(storageId, path)
      .then((entries) => {
        if (!cancelled) {
          setFolders(
            entries
              .filter((entry) => entry.type === "folder")
              .sort((a, b) => a.name.localeCompare(b.name))
          );
        }
      })
      .catch((listError: unknown) => {
        if (!cancelled) {
          setFolders([]);
          setBrowseError(listError instanceof Error ? listError.message : "Could not list this folder");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, storageId, path]);

  const segments = splitSegments(path);

  const confirm = async (): Promise<void> => {
    if (submitting) {
      return;
    }
    if (!storageId) {
      setError("Destination storage is required.");
      return;
    }
    const normalizedPath = path.trim() || "/";
    if (nameLabel && !name.trim()) {
      setError(`${nameLabel} is required.`);
      return;
    }
    try {
      setSubmitting(true);
      setError("");
      await onConfirm(storageId, normalizedPath, name.trim());
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : "Unable to queue the action.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BaseModal title={title} open={open} onClose={onClose} onConfirm={() => void confirm()} confirmLabel={submitting ? "Queueing..." : confirmLabel}>
      <div className="space-y-3">
        {description ? <p className="text-sm text-muted">{description}</p> : null}
        {storages.length > 1 ? (
          <div>
            <label className="mb-1 block text-xs font-semibold">Destination Storage</label>
            <select
              className="ui-input w-full rounded-lg border px-3 py-2"
              value={storageId}
              onChange={(event) => {
                setStorageId(event.target.value);
                setPath("/");
              }}
            >
              {storages.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="text-sm text-muted">
            Destination on <strong>{storage?.name ?? "storage"}</strong>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-1 rounded-lg border p-2 text-sm" style={{ borderColor: "var(--border)" }}>
          {segments.map((segment) => (
            <button
              key={segment.path}
              type="button"
              className="rounded px-1 hover:bg-[var(--selection-bg)]"
              onClick={() => setPath(segment.path)}
            >
              {segment.label}
            </button>
          ))}
        </div>
        <div className="max-h-56 overflow-y-auto rounded-lg border p-1" style={{ borderColor: "var(--border)" }}>
          {path !== "/" ? (
            <button
              type="button"
              className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-[var(--selection-bg)]"
              onClick={() => setPath(parentOf(path))}
            >
              ..
            </button>
          ) : null}
          {loading ? <p className="px-2 py-1 text-sm text-muted">Loading...</p> : null}
          {!loading && folders.length === 0 && !browseError ? (
            <p className="px-2 py-1 text-sm text-muted">No subfolders.</p>
          ) : null}
          {folders.map((folder) => (
            <button
              key={folder.path}
              type="button"
              className="block w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-[var(--selection-bg)]"
              onClick={() => setPath(folder.path)}
            >
              {folder.name}
            </button>
          ))}
        </div>
        {browseError ? <p className="text-xs text-danger">{browseError}</p> : null}
        {nameLabel ? (
          <div>
            <label className="mb-1 block text-xs font-semibold">{nameLabel}</label>
            <input
              className="ui-input w-full rounded-lg border px-3 py-2"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        ) : null}
        {error ? <p className="text-xs text-danger">{error}</p> : null}
      </div>
    </BaseModal>
  );
};
