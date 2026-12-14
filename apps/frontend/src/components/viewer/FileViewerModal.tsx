import { useEffect, useState } from "react";
import type { FileSystemEntry } from "@mfm/shared";
import { BaseModal } from "../ui/BaseModal";
import { fileContentUrl, saveTextFile } from "../../lib/api";
import { viewerKindFor } from "../../lib/file-kind";
import { DocumentViewer } from "./DocumentViewers";

const TEXT_EDIT_LIMIT_BYTES = 5 * 1024 * 1024;

interface FileViewerModalProps {
  target: FileSystemEntry | null;
  onClose: () => void;
  onSaved: () => void;
}

export const FileViewerModal = ({ target, onClose, onSaved }: FileViewerModalProps): JSX.Element | null => {
  // `saved` is the content on the server. `draft` is what the editor shows.
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const storageId = target?.storageId;
  const path = target?.path;
  const kind = target ? viewerKindFor(target.name) : "other";
  const tooLargeToEdit = (target?.sizeBytes ?? 0) > TEXT_EDIT_LIMIT_BYTES;
  const loadsText = kind === "text" && !tooLargeToEdit;

  useEffect(() => {
    setSaved(null);
    setDraft("");
    setEditing(false);
    setSaving(false);
    setLoadError(null);
    setSaveError(null);

    if (!storageId || !path || !loadsText) {
      return;
    }

    const controller = new AbortController();
    fetch(fileContentUrl(storageId, path, true), { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Failed to load file (HTTP ${response.status})`);
        }
        return response.text();
      })
      .then((content) => {
        setSaved(content);
        setDraft(content);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setLoadError(error instanceof Error ? error.message : "Failed to load file");
        }
      });

    return () => controller.abort();
  }, [storageId, path, loadsText]);

  const dirty = editing && saved !== null && draft !== saved;

  const requestClose = (): void => {
    if (dirty && !window.confirm("Discard unsaved changes?")) {
      return;
    }
    onClose();
  };

  const save = async (): Promise<void> => {
    if (!storageId || !path) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveTextFile(storageId, path, draft);
      setSaved(draft);
      setEditing(false);
      onSaved();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Failed to save file");
    } finally {
      setSaving(false);
    }
  };

  const cancelEdit = (): void => {
    setDraft(saved ?? "");
    setEditing(false);
    setSaveError(null);
  };

  const renderBody = (entry: FileSystemEntry): JSX.Element => {
    const inlineUrl = fileContentUrl(entry.storageId, entry.path, true);

    if (kind === "image") {
      return (
        <div className="flex justify-center">
          <img src={inlineUrl} alt={entry.name} className="max-h-[75vh] max-w-full rounded-lg" />
        </div>
      );
    }

    if (kind === "video") {
      return <video controls preload="metadata" src={inlineUrl} className="max-h-[75vh] w-full rounded-lg bg-bg" />;
    }

    if (kind === "pdf" || kind === "word" || kind === "spreadsheet") {
      return <DocumentViewer kind={kind} url={inlineUrl} />;
    }

    if (kind === "text") {
      if (tooLargeToEdit) {
        return <p className="text-sm text-muted">This file is larger than 5 MB and cannot be opened in the editor. Use Download instead.</p>;
      }
      if (loadError) {
        return (
          <p role="alert" className="text-sm text-danger">
            {loadError}
          </p>
        );
      }
      if (saved === null) {
        return <p className="text-sm text-muted">Loading...</p>;
      }

      return (
        <div className="flex flex-col gap-3">
          <textarea
            aria-label={`Contents of ${entry.name}`}
            className="ui-input h-[70vh] w-full resize-none rounded-lg border p-3 font-mono text-sm"
            value={draft}
            readOnly={!editing}
            spellCheck={false}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="flex items-center justify-end gap-2">
            {saveError ? (
              <span role="alert" className="mr-auto text-sm text-danger">
                {saveError}
              </span>
            ) : null}
            {editing ? (
              <>
                <button type="button" className="btn btn-secondary" onClick={cancelEdit} disabled={saving}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void save()}
                  disabled={!dirty || saving}
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>
                Edit
              </button>
            )}
          </div>
        </div>
      );
    }

    return <p className="text-sm text-muted">No preview is available for this file type. Use Download to open it.</p>;
  };

  return (
    <BaseModal title={target?.name ?? ""} open={Boolean(target)} onClose={requestClose} wide>
      {target ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 text-sm text-muted">
            <span className="truncate">{target.path}</span>
            <a
              className="ui-border shrink-0 rounded-lg border px-3 py-1 text-text"
              href={fileContentUrl(target.storageId, target.path, false)}
              rel="noreferrer"
            >
              Download
            </a>
          </div>
          {renderBody(target)}
        </div>
      ) : null}
    </BaseModal>
  );
};
