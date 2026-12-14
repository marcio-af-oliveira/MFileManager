import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FileSystemEntry } from "@mfm/shared";
import { BaseModal } from "../ui/BaseModal";
import { fileContentUrl, fetchOnlyOfficeConfig, saveTextFile, type OnlyOfficeConfig } from "../../lib/api";
import { viewerKindFor } from "../../lib/file-kind";
import { formatStructuredText, structuredFormatFor } from "../../lib/structured-format";
import { createEditorHistory, enterEdit, indentEdit, type TextEdit } from "../../lib/text-editor";
import { DocumentViewer } from "./DocumentViewers";
import { OnlyOfficeViewer } from "./OnlyOfficeViewer";

const TEXT_EDIT_LIMIT_BYTES = 5 * 1024 * 1024;

// Kinds the OnlyOffice viewer handles when a Document Server is configured.
const ONLYOFFICE_KINDS = new Set(["pdf", "word", "spreadsheet", "presentation"]);

// Keeps a viewer crash inside the modal: the rest of the app stays usable and the error is visible.
class ViewerErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <p role="alert" className="text-sm text-danger">
          The preview failed: {this.state.error.message}. Use Download to open the file, or close and reopen this
          dialog.
        </p>
      );
    }
    return this.props.children;
  }
}

interface FileViewerModalProps {
  target: FileSystemEntry | null;
  onClose: () => void;
  onSaved: () => void;
  onlyOfficeEnabled?: boolean;
}

export const FileViewerModal = ({
  target,
  onClose,
  onSaved,
  onlyOfficeEnabled = false
}: FileViewerModalProps): JSX.Element | null => {
  // `saved` is the content on the server. `draft` is what the editor shows.
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const [videoFailed, setVideoFailed] = useState(false);
  const [formatError, setFormatError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  // Selection to restore after a programmatic edit (Tab, Shift+Tab, Enter auto-indent, undo/redo).
  const pendingSelection = useRef<[number, number] | null>(null);
  // Snapshot undo/redo stack; bumping the version state re-renders the Undo/Redo disabled states.
  const historyRef = useRef(createEditorHistory());
  const [, setHistoryVersion] = useState(0);

  const storageId = target?.storageId;
  const path = target?.path;
  const kind = target ? viewerKindFor(target.name) : "other";
  const tooLargeToEdit = (target?.sizeBytes ?? 0) > TEXT_EDIT_LIMIT_BYTES;
  const loadsText = kind === "text" && !tooLargeToEdit;
  const usesOnlyOffice = onlyOfficeEnabled && ONLYOFFICE_KINDS.has(kind);
  // JSON and YAML files get a Format button in the editor; the viewer stays the plain textarea.
  const structuredFormat = target ? structuredFormatFor(target.name) : null;

  const [onlyOffice, setOnlyOffice] = useState<OnlyOfficeConfig | null>(null);
  const [onlyOfficeError, setOnlyOfficeError] = useState<string | null>(null);

  useEffect(() => {
    setOnlyOffice(null);
    setOnlyOfficeError(null);
    if (!usesOnlyOffice || !storageId || !path) {
      return;
    }
    let cancelled = false;
    fetchOnlyOfficeConfig(storageId, path)
      .then((config) => {
        if (!cancelled) {
          setOnlyOffice(config);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setOnlyOfficeError(error instanceof Error ? error.message : "Failed to prepare the OnlyOffice viewer");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [usesOnlyOffice, storageId, path]);

  useEffect(() => {
    setSaved(null);
    setDraft("");
    setEditing(false);
    setSaving(false);
    setLoadError(null);
    setSaveError(null);
    setFindOpen(false);
    setFindQuery("");
    setFindIndex(0);
    setVideoFailed(false);
    setFormatError(null);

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

  useEffect(() => {
    if (pendingSelection.current) {
      const [start, end] = pendingSelection.current;
      pendingSelection.current = null;
      textareaRef.current?.setSelectionRange(start, end);
    }
  }, [draft]);

  const applyTextEdit = (edit: TextEdit): void => {
    historyRef.current.record(edit, false);
    setDraft(edit.value);
    setHistoryVersion((version) => version + 1);
    setFormatError(null);
    pendingSelection.current = [edit.selectionStart, edit.selectionEnd];
  };

  const undo = (): void => {
    const entry = historyRef.current.undo();
    if (!entry) {
      return;
    }
    setDraft(entry.value);
    setHistoryVersion((version) => version + 1);
    setFormatError(null);
    pendingSelection.current = [entry.selectionStart, entry.selectionEnd];
  };

  const redo = (): void => {
    const entry = historyRef.current.redo();
    if (!entry) {
      return;
    }
    setDraft(entry.value);
    setHistoryVersion((version) => version + 1);
    setFormatError(null);
    pendingSelection.current = [entry.selectionStart, entry.selectionEnd];
  };

  const findMatches = useMemo(() => {
    const query = findQuery.toLowerCase();
    if (!query) {
      return [] as number[];
    }
    const haystack = draft.toLowerCase();
    const matches: number[] = [];
    let index = haystack.indexOf(query);
    while (index !== -1) {
      matches.push(index);
      index = haystack.indexOf(query, index + query.length);
    }
    return matches;
  }, [draft, findQuery]);

  const selectMatch = (index: number): void => {
    const textarea = textareaRef.current;
    if (!textarea || findMatches.length === 0) {
      return;
    }
    const clamped = ((index % findMatches.length) + findMatches.length) % findMatches.length;
    setFindIndex(clamped);
    const start = findMatches[clamped];
    textarea.focus();
    textarea.setSelectionRange(start, start + findQuery.length);
  };

  const openFind = (): void => {
    if (!loadsText || saved === null) {
      return;
    }
    setFindOpen(true);
    window.setTimeout(() => findInputRef.current?.select(), 0);
  };

  const closeFind = (): void => {
    setFindOpen(false);
    textareaRef.current?.focus();
  };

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
    setFormatError(null);
    historyRef.current.reset({ value: saved ?? "", selectionStart: 0, selectionEnd: 0 });
    setHistoryVersion((version) => version + 1);
  };

  const formatDraft = (): void => {
    if (!structuredFormat) {
      return;
    }
    try {
      const formatted = formatStructuredText(structuredFormat, draft);
      historyRef.current.record(
        { value: formatted, selectionStart: 0, selectionEnd: 0 },
        false
      );
      setDraft(formatted);
      setHistoryVersion((version) => version + 1);
      pendingSelection.current = [0, 0];
      setFormatError(null);
    } catch (error) {
      setFormatError(error instanceof Error ? `Invalid JSON: ${error.message}` : "Formatting failed");
    }
  };

  const startEditing = (): void => {
    if (saved === null) {
      return;
    }
    historyRef.current.reset({ value: saved, selectionStart: 0, selectionEnd: 0 });
    setHistoryVersion((version) => version + 1);
    setEditing(true);
  };

  const renderBody = (entry: FileSystemEntry): JSX.Element => {
    const inlineUrl = fileContentUrl(entry.storageId, entry.path, true);

    if (usesOnlyOffice) {
      if (onlyOfficeError) {
        return (
          <p role="alert" className="text-sm text-danger">
            {onlyOfficeError}
          </p>
        );
      }
      if (!onlyOffice) {
        return <p className="text-sm text-muted">Preparing document viewer...</p>;
      }
      return <OnlyOfficeViewer docServer={onlyOffice.apiOrigin} config={onlyOffice.config} />;
    }

    if (kind === "image") {
      return (
        <div className="flex justify-center">
          <img src={inlineUrl} alt={entry.name} className="max-h-[75vh] max-w-full rounded-lg" />
        </div>
      );
    }

    if (kind === "video") {
      // Browsers cannot decode some formats (H.263 in 3gp, wmv, mpeg...). Some of them fail silently
      // with a black picture instead of an error event, so known cases skip the player and go straight
      // to the warning; everything else tries direct playback first.
      const knownUnsupported = ["3gp", "3g2", "wmv", "flv", "vob", "mpg", "mpeg"].includes(
        entry.name.slice(entry.name.lastIndexOf(".") + 1).toLowerCase()
      );
      if (videoFailed || knownUnsupported) {
        return (
          <p role="alert" className="text-sm text-warning">
            This app cannot show this video format in the browser. Use Download to save it and open it in a local
            player.
          </p>
        );
      }
      return (
        <video
          controls
          preload="metadata"
          playsInline
          src={inlineUrl}
          onError={() => setVideoFailed(true)}
          className="max-h-[75vh] w-full rounded-lg bg-bg"
        />
      );
    }

    // The built-in viewers only cover pdf.js, mammoth (.docx) and read-excel-file (.xlsx).
    // Other Office formats need the OnlyOffice viewer and fall back to a download hint.
    const lowerName = entry.name.toLowerCase();
    if (kind === "pdf" || kind === "word" || kind === "spreadsheet" || kind === "presentation") {
      const viewerKind =
        kind === "pdf" || lowerName.endsWith(".pdf")
          ? "pdf"
          : kind === "word" && lowerName.endsWith(".docx")
            ? "word"
            : kind === "spreadsheet" && lowerName.endsWith(".xlsx")
              ? "spreadsheet"
              : null;
      return viewerKind ? (
        <DocumentViewer kind={viewerKind} url={inlineUrl} />
      ) : (
        <p className="text-sm text-muted">
          This document format needs an OnlyOffice Document Server to preview. Use Download to open it.
        </p>
      );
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

      if (editing) {
        return (
          <div className="flex flex-col gap-3">
            {findOpen ? (
              <div className="flex items-center gap-2">
                <input
                  ref={findInputRef}
                  type="text"
                  value={findQuery}
                  placeholder="Find in file"
                  className="ui-input w-56 rounded-lg border px-2 py-1 text-sm"
                  onChange={(event) => {
                    setFindQuery(event.target.value);
                    setFindIndex(0);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      selectMatch(event.shiftKey ? findIndex - 1 : findIndex + 1);
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      closeFind();
                    }
                  }}
                />
                <span className="text-xs text-muted">
                  {findQuery
                    ? findMatches.length > 0
                      ? `${findIndex + 1} of ${findMatches.length}`
                      : "No matches"
                    : ""}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary px-2 py-1 text-xs"
                  onClick={() => selectMatch(findIndex - 1)}
                  disabled={findMatches.length === 0}
                >
                  Prev
                </button>
                <button
                  type="button"
                  className="btn btn-secondary px-2 py-1 text-xs"
                  onClick={() => selectMatch(findIndex + 1)}
                  disabled={findMatches.length === 0}
                >
                  Next
                </button>
                <button type="button" className="btn btn-secondary px-2 py-1 text-xs" onClick={closeFind}>
                  Close
                </button>
              </div>
            ) : null}
            <textarea
              ref={textareaRef}
              aria-label={`Contents of ${entry.name}`}
              className="ui-input h-[70vh] w-full resize-none rounded-lg border p-3 font-mono text-sm"
              value={draft}
              readOnly={!editing}
              spellCheck={false}
              onChange={(event) => {
                historyRef.current.record(
                  {
                    value: event.currentTarget.value,
                    selectionStart: event.currentTarget.selectionStart,
                    selectionEnd: event.currentTarget.selectionEnd
                  },
                  true
                );
                setDraft(event.currentTarget.value);
                setHistoryVersion((version) => version + 1);
                setFormatError(null);
              }}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
                  event.preventDefault();
                  openFind();
                } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
                  event.preventDefault();
                  undo();
                } else if (
                  (event.ctrlKey || event.metaKey) &&
                  (event.key.toLowerCase() === "y" || (event.shiftKey && event.key.toLowerCase() === "z"))
                ) {
                  event.preventDefault();
                  redo();
                } else if (event.key === "Escape" && findOpen) {
                  event.preventDefault();
                  closeFind();
                } else if (event.key === "Tab" && editing) {
                  event.preventDefault();
                  applyTextEdit(indentEdit(draft, event.currentTarget.selectionStart, event.currentTarget.selectionEnd, event.shiftKey));
                } else if (event.key === "Enter" && editing && !event.shiftKey && !event.altKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  applyTextEdit(enterEdit(draft, event.currentTarget.selectionStart));
                }
              }}
            />
            <div className="flex items-center justify-end gap-2">
              {formatError ? (
                <span role="alert" className="mr-auto max-w-[60%] truncate text-sm text-danger" title={formatError}>
                  {formatError}
                </span>
              ) : saveError ? (
                <span role="alert" className="mr-auto text-sm text-danger">
                  {saveError}
                </span>
              ) : null}
              <button
                type="button"
                className="btn btn-secondary px-2 py-1 text-xs"
                onClick={undo}
                disabled={!historyRef.current.canUndo()}
                title="Undo (Ctrl+Z)"
              >
                Undo
              </button>
              <button
                type="button"
                className="btn btn-secondary px-2 py-1 text-xs"
                onClick={redo}
                disabled={!historyRef.current.canRedo()}
                title="Redo (Ctrl+Y)"
              >
                Redo
              </button>
              <button type="button" className="btn btn-secondary px-2 py-1 text-xs" onClick={openFind}>
                Find
              </button>
              <button type="button" className="btn btn-secondary" onClick={cancelEdit} disabled={saving}>
                Cancel
              </button>
              {structuredFormat ? (
                <button type="button" className="btn btn-secondary" onClick={formatDraft}>
                  Format
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void save()}
                disabled={!dirty || saving}
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        );
      }

      return (
        <div className="flex flex-col gap-3">
          {findOpen ? (
            <div className="flex items-center gap-2">
              <input
                ref={findInputRef}
                type="text"
                value={findQuery}
                placeholder="Find in file"
                className="ui-input w-56 rounded-lg border px-2 py-1 text-sm"
                onChange={(event) => {
                  setFindQuery(event.target.value);
                  setFindIndex(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    selectMatch(event.shiftKey ? findIndex - 1 : findIndex + 1);
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    closeFind();
                  }
                }}
              />
              <span className="text-xs text-muted">
                {findQuery
                  ? findMatches.length > 0
                    ? `${findIndex + 1} of ${findMatches.length}`
                    : "No matches"
                  : ""}
              </span>
              <button
                type="button"
                className="btn btn-secondary px-2 py-1 text-xs"
                onClick={() => selectMatch(findIndex - 1)}
                disabled={findMatches.length === 0}
              >
                Prev
              </button>
              <button
                type="button"
                className="btn btn-secondary px-2 py-1 text-xs"
                onClick={() => selectMatch(findIndex + 1)}
                disabled={findMatches.length === 0}
              >
                Next
              </button>
              <button type="button" className="btn btn-secondary px-2 py-1 text-xs" onClick={closeFind}>
                Close
              </button>
            </div>
          ) : null}
          <textarea
            ref={textareaRef}
            aria-label={`Contents of ${entry.name}`}
            className="ui-input h-[70vh] w-full resize-none rounded-lg border p-3 font-mono text-sm"
            value={draft}
            readOnly
            spellCheck={false}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
                event.preventDefault();
                openFind();
              } else if (event.key === "Escape" && findOpen) {
                event.preventDefault();
                closeFind();
              }
            }}
          />
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="btn btn-secondary px-2 py-1 text-xs" onClick={openFind}>
              Find
            </button>
            <button type="button" className="btn btn-secondary" onClick={startEditing}>
              Edit
            </button>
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
          <ViewerErrorBoundary key={`${target.storageId}/${target.path}`}>{renderBody(target)}</ViewerErrorBoundary>
        </div>
      ) : null}
    </BaseModal>
  );
};
