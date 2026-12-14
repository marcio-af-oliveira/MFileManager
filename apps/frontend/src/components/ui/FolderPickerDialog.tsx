import { useEffect, useState } from "react";
import type { FileSystemEntry, StorageConfig } from "@mfm/shared";
import { BaseModal } from "./BaseModal";
import { listEntries } from "../../lib/api";

interface FolderPickerDialogProps {
  open: boolean;
  title: string;
  confirmLabel: string;
  // Compress and extract write through the source's storage, so browsing stays on one storage.
  storage: StorageConfig | undefined;
  initialPath: string;
  // When set, the dialog also asks for the new archive's name.
  nameLabel?: string;
  initialName?: string;
  onClose: () => void;
  onConfirm: (destinationPath: string, name: string) => Promise<void>;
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

// Destination picker for compress/extract: browse the folders of one storage and pick one, with an
// optional name field for the new archive.
export const FolderPickerDialog = ({
  open,
  title,
  confirmLabel,
  storage,
  initialPath,
  nameLabel,
  initialName,
  onClose,
  onConfirm
}: FolderPickerDialogProps): JSX.Element => {
  const [path, setPath] = useState(initialPath || "/");
  const [name, setName] = useState(initialName ?? "");
  const [folders, setFolders] = useState<FileSystemEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    setPath(initialPath || "/");
    setName(initialName ?? "");
    setError("");
    setSubmitting(false);
  }, [open, initialPath, initialName]);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setBrowseError(null);
    listEntries(storage?.id ?? "", path)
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
  }, [open, storage?.id, path]);

  const segments = splitSegments(path);

  const confirm = async (): Promise<void> => {
    if (submitting) {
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
      await onConfirm(normalizedPath, name.trim());
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : "Unable to queue the action.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BaseModal title={title} open={open} onClose={onClose} onConfirm={() => void confirm()} confirmLabel={submitting ? "Queueing..." : confirmLabel}>
      <div className="space-y-3">
        <p className="text-sm text-muted">
          Destination on <strong>{storage?.name ?? "storage"}</strong>
        </p>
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
        <div>
          <label className="mb-1 block text-xs font-semibold">Destination Path</label>
          <input
            className="ui-input w-full rounded-lg border px-3 py-2"
            value={path}
            onChange={(event) => setPath(event.target.value)}
            placeholder="/target/path"
          />
        </div>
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
