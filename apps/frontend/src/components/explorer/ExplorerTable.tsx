import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import type { DetailsColumn, FileSystemEntry, GroupBy, SortDir, SortKey, ViewMode } from "@mfm/shared";
import { formatBytes } from "../../lib/format";
import { isArchiveName } from "../../lib/file-kind";
import type { EntryGroup } from "../../lib/listing";
import type { OpenMode, SelectMode } from "../../lib/selection";
import { isZoomableMode } from "../../lib/views";
import { ArrowUpIcon, FileIcon, FolderIcon, PinIcon, TrashIcon } from "../icons/AppIcons";
import { ContextMenu, MenuOverlay, type ContextMenuAction } from "../ui/ContextMenu";

const LONG_PRESS_MS = 500;
const LONG_PRESS_TOLERANCE_PX = 10;

interface ExplorerTableProps {
  entries: FileSystemEntry[];
  loading: boolean;
  error?: string | null;
  selectedPaths: string[];
  activeActionsCount: number;
  actionsBusy: boolean;
  openMode: OpenMode;
  viewMode: ViewMode;
  iconSize: number;
  onIconSizeChange: (size: number) => void;
  onRetry: () => void;
  onNavigateUp: (() => void) | null;
  onOpen: (entry: FileSystemEntry) => void;
  onSelect: (entry: FileSystemEntry, mode: SelectMode) => void;
  onSetSelection: (paths: string[]) => void;
  onClearSelection: () => void;
  onPinFolder: (entry: FileSystemEntry) => void;
  onRename: (entry: FileSystemEntry) => void;
  onCopy: (entry: FileSystemEntry) => void;
  onCut: (entry: FileSystemEntry) => void;
  // Path of the entry pending cut in this storage's view (rendered dimmed), otherwise null.
  cutPath: string | null;
  // Null when there is nothing to paste (empty clipboard or no storage selected).
  onPaste: (() => void) | null;
  onBackup: (entry: FileSystemEntry) => void;
  onDelete: (entry: FileSystemEntry) => void;
  onCompress: (entry: FileSystemEntry, mode: "here" | "to") => void;
  onExtract: (entry: FileSystemEntry, mode: "here" | "to") => void;
  // Null when there is no storage selected: nowhere to create into, so no create menu.
  onCreateFolder: (() => void) | null;
  onCreateFile: (() => void) | null;
  unavailableSizeKeys: Set<string>;
  sortKey: SortKey;
  sortDir: SortDir;
  onSortHeader: (key: SortKey) => void;
  groups: EntryGroup[];
  groupBy: GroupBy;
  collapsedGroups: Set<string>;
  onToggleGroup: (id: string) => void;
  onSelectGroup: (paths: string[]) => void;
  hiddenColumns: DetailsColumn[];
  storageName: (storageId: string) => string;
}

const OPTIONAL_COLUMNS: DetailsColumn[] = ["type", "size", "modified", "storage", "path"];

// Nearest item in the arrow direction, measured on screen so it works for every icon and list layout.
const geometryNeighbor = (container: HTMLElement, from: string | null, key: string): string | null => {
  const origin = from ? container.querySelector<HTMLElement>(`[data-path="${CSS.escape(from)}"]`) : null;
  if (!origin) {
    return null;
  }
  const base = origin.getBoundingClientRect();
  let best = null as { path: string; score: number } | null;
  container.querySelectorAll<HTMLElement>("[data-path]").forEach((element) => {
    const path = element.dataset.path;
    if (!path || path === from) {
      return;
    }
    const rect = element.getBoundingClientRect();
    const dx = rect.left - base.left;
    const dy = rect.top - base.top;
    const offsets: Record<string, [number, number]> = {
      ArrowDown: [dy, Math.abs(dx)],
      ArrowUp: [-dy, Math.abs(dx)],
      ArrowRight: [dx, Math.abs(dy)],
      ArrowLeft: [-dx, Math.abs(dy)]
    };
    const offset = offsets[key];
    if (!offset || offset[0] <= 2) {
      return;
    }
    const score = offset[0] * 1000 + offset[1];
    if (!best || score < best.score) {
      best = { path, score };
    }
  });
  return best ? best.path : null;
};

export const ExplorerTable = ({
  entries,
  loading,
  error,
  selectedPaths,
  activeActionsCount,
  actionsBusy,
  openMode,
  viewMode,
  iconSize,
  onIconSizeChange,
  onRetry,
  onNavigateUp,
  onOpen,
  onSelect,
  onSetSelection,
  onClearSelection,
  onPinFolder,
  onRename,
  onCopy,
  onCut,
  cutPath,
  onPaste,
  onBackup,
  onDelete,
  onCompress,
  onExtract,
  onCreateFolder,
  onCreateFile,
  unavailableSizeKeys,
  sortKey,
  sortDir,
  onSortHeader,
  groups,
  groupBy,
  collapsedGroups,
  onToggleGroup,
  onSelectGroup,
  hiddenColumns,
  storageName
}: ExplorerTableProps): JSX.Element => {
  const [contextAnchor, setContextAnchor] = useState<{ x: number; y: number } | null>(null);
  const [contextEntry, setContextEntry] = useState<FileSystemEntry | null>(null);
  const [backgroundAnchor, setBackgroundAnchor] = useState<{ x: number; y: number } | null>(null);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const selectedSet = useMemo(() => new Set(selectedPaths), [selectedPaths]);
  const selectionActive = selectedPaths.length > 0;
  const entryByPath = useMemo(() => new Map(entries.map((entry) => [entry.path, entry])), [entries]);

  // A click that follows a gutter press or a long press has already changed the selection.
  const suppressClickRef = useRef(false);
  const longPressedRef = useRef(false);
  const longPressTimerRef = useRef<{ timer: number; x: number; y: number } | null>(null);
  const dragRef = useRef<{ selectWhenDragging: boolean; visited: Set<string> } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const entryFromTarget = (target: EventTarget): FileSystemEntry | undefined => {
    const row = (target as HTMLElement).closest<HTMLElement>("[data-path]");
    return row?.dataset.path ? entryByPath.get(row.dataset.path) : undefined;
  };

  const openEntryMenu = (entry: FileSystemEntry, x: number, y: number): void => {
    if (!selectedSet.has(entry.path)) {
      onSelect(entry, "replace");
    }
    setBackgroundAnchor(null);
    setContextEntry(entry);
    setContextAnchor({ x, y });
  };

  const cancelLongPress = (): void => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current.timer);
      longPressTimerRef.current = null;
    }
  };

  const onBodyPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    suppressClickRef.current = false;
    longPressedRef.current = false;
    if (target.closest("[data-actions]")) {
      return;
    }
    const entry = entryFromTarget(target);
    if (!entry) {
      return;
    }

    if (event.pointerType === "touch") {
      const x = event.clientX;
      const y = event.clientY;
      cancelLongPress();
      const timer = window.setTimeout(() => {
        longPressTimerRef.current = null;
        longPressedRef.current = true;
        suppressClickRef.current = true;
        onSelect(entry, "toggle");
        navigator.vibrate?.(10);
      }, LONG_PRESS_MS);
      longPressTimerRef.current = { timer, x, y };
      return;
    }

    // Pressing the checkbox column toggles this row now and carries the state across rows while dragging.
    if (event.button === 0 && target.closest("[data-gutter]")) {
      const selectWhenDragging = !selectedSet.has(entry.path);
      dragRef.current = { selectWhenDragging, visited: new Set([entry.path]) };
      suppressClickRef.current = true;
      onSelect(entry, "toggle");
    }
  };

  const onBodyPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const pending = longPressTimerRef.current;
    if (!pending || event.pointerType !== "touch") {
      return;
    }
    if (Math.abs(event.clientX - pending.x) > LONG_PRESS_TOLERANCE_PX || Math.abs(event.clientY - pending.y) > LONG_PRESS_TOLERANCE_PX) {
      cancelLongPress();
    }
  };

  const onBodyPointerOver = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    // Stop when the primary button has been released outside the table.
    if ((event.buttons & 1) === 0) {
      dragRef.current = null;
      return;
    }
    const entry = entryFromTarget(event.target);
    if (!entry || drag.visited.has(entry.path)) {
      return;
    }
    drag.visited.add(entry.path);
    if (selectedSet.has(entry.path) !== drag.selectWhenDragging) {
      onSelect(entry, "toggle");
    }
  };

  const endPointerInteraction = (): void => {
    dragRef.current = null;
    cancelLongPress();
  };

  // Rubber-band: a drag that starts outside any row selects the rows it crosses. Ctrl/Cmd adds to the selection.
  const bandRef = useRef<{ startX: number; startY: number; base: string[]; additive: boolean } | null>(null);
  const [band, setBand] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  const onContainerPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest("[data-path], [data-group], [data-up], thead")) {
      return;
    }
    bandRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      base: selectedPaths,
      additive: event.ctrlKey || event.metaKey
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onContainerPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const start = bandRef.current;
    if (!start) {
      return;
    }
    const left = Math.min(start.startX, event.clientX);
    const right = Math.max(start.startX, event.clientX);
    const top = Math.min(start.startY, event.clientY);
    const bottom = Math.max(start.startY, event.clientY);
    setBand({ left, top, width: right - left, height: bottom - top });

    const hit: string[] = [];
    event.currentTarget.querySelectorAll<HTMLElement>("[data-path]").forEach((row) => {
      const rect = row.getBoundingClientRect();
      if (rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top && row.dataset.path) {
        hit.push(row.dataset.path);
      }
    });
    const next = start.additive ? [...new Set([...start.base, ...hit])] : hit;
    onSetSelection(next);
  };

  const endRubberBand = (): void => {
    bandRef.current = null;
    setBand(null);
  };

  // Ctrl+wheel zooms the icon size in the three scalable modes. Registered directly so preventDefault works.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }
    const onWheel = (event: WheelEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || !isZoomableMode(viewMode)) {
        return;
      }
      event.preventDefault();
      onIconSizeChange(iconSize * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [viewMode, iconSize, onIconSizeChange]);

  // Keep the focused item in view when the layout changes.
  useEffect(() => {
    if (focusedPath) {
      scrollRef.current?.querySelector(`[data-path="${CSS.escape(focusedPath)}"]`)?.scrollIntoView({ block: "nearest" });
    }
  }, [viewMode]);

  const onBodyClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const target = event.target as HTMLElement;
    if (target.closest("[data-actions]")) {
      return;
    }
    if (target.closest("[data-up]")) {
      if (openMode === "single-click" && !selectionActive && event.detail === 1) {
        onNavigateUp?.();
      }
      return;
    }
    const entry = entryFromTarget(target);
    if (!entry) {
      return;
    }

    setFocusedPath(entry.path);
    // The second click of a double-click is handled by onBodyDoubleClick.
    if (event.detail > 1) {
      return;
    }
    if (event.shiftKey) {
      onSelect(entry, "range");
      return;
    }
    if (event.ctrlKey || event.metaKey || target.closest("[data-gutter]")) {
      onSelect(entry, "toggle");
      return;
    }
    if (openMode === "single-click" && !selectionActive && target.closest("[data-name]")) {
      onOpen(entry);
      return;
    }
    onSelect(entry, selectionActive ? "toggle" : "replace");
  };

  const onBodyDoubleClick = (event: MouseEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    if (openMode !== "double-click" || target.closest("[data-actions], [data-gutter]")) {
      return;
    }
    if (target.closest("[data-up]")) {
      onNavigateUp?.();
      return;
    }
    const entry = entryFromTarget(target);
    if (entry) {
      onOpen(entry);
    }
  };

  const onBodyContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
    const entry = entryFromTarget(event.target);
    if (!entry) {
      // Right click on the empty area (no entry under the cursor): menu with create actions.
      if (!onCreateFolder || !onCreateFile) {
        // No storage selected means there is nothing to create into: no menu at all.
        return;
      }
      event.preventDefault();
      if (longPressedRef.current) {
        return;
      }
      setBackgroundAnchor({ x: event.clientX, y: event.clientY });
      return;
    }
    event.preventDefault();
    // A long press already toggled the selection; its context-menu event should not open a menu.
    if (longPressedRef.current) {
      return;
    }
    openEntryMenu(entry, event.clientX, event.clientY);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape" && selectionActive) {
      event.preventDefault();
      onClearSelection();
      return;
    }
    if (!focusedPath) {
      const first = entries[0];
      if (first && event.key.startsWith("Arrow")) {
        event.preventDefault();
        setFocusedPath(first.path);
        onSelect(first, "replace");
      }
      return;
    }
    const focused = entryByPath.get(focusedPath);
    if (!focused) {
      return;
    }

    if (event.key === " ") {
      event.preventDefault();
      onSelect(focused, event.shiftKey ? "range" : "toggle");
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      onOpen(focused);
      return;
    }
    if (event.key.startsWith("Arrow")) {
      event.preventDefault();
      let nextPath: string | null = null;
      if (viewMode === "details") {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
          return;
        }
        const index = entries.findIndex((entry) => entry.path === focusedPath);
        const step = event.key === "ArrowDown" ? 1 : -1;
        nextPath = entries[Math.min(entries.length - 1, Math.max(0, index + step))]?.path ?? null;
      } else {
        nextPath = geometryNeighbor(event.currentTarget, focusedPath, event.key);
      }
      const next = nextPath ? entryByPath.get(nextPath) : undefined;
      if (!next) {
        return;
      }
      setFocusedPath(next.path);
      onSelect(next, event.shiftKey ? "range" : "replace");
      event.currentTarget.querySelector(`[data-path="${CSS.escape(next.path)}"]`)?.scrollIntoView({ block: "nearest" });
    }
  };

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
        id: "rename",
        label: "Rename",
        onClick: () => onRename(contextEntry)
      },
      {
        id: "copy",
        label: "Copy",
        onClick: () => onCopy(contextEntry)
      },
      {
        id: "cut",
        label: "Cut",
        onClick: () => onCut(contextEntry)
      }
    ];

    // Backup duplicates a file as "<name>.bak"; folders have no backup action.
    if (contextEntry.type === "file") {
      actions.push({
        id: "backup",
        label: "Backup",
        onClick: () => onBackup(contextEntry)
      });
    }

    if (contextEntry.type === "folder") {
      actions.push({
        id: "pin",
        label: "Pin folder",
        onClick: () => onPinFolder(contextEntry)
      });
    }

    if (contextEntry.type === "file" && isArchiveName(contextEntry.name)) {
      actions.push(
        {
          id: "extract-here",
          label: "Extract here",
          onClick: () => onExtract(contextEntry, "here")
        },
        {
          id: "extract-to",
          label: "Extract to...",
          onClick: () => onExtract(contextEntry, "to")
        }
      );
    }

    actions.push(
      {
        id: "compress-here",
        label: "Compress here",
        onClick: () => onCompress(contextEntry, "here")
      },
      {
        id: "compress-to",
        label: "Compress to...",
        onClick: () => onCompress(contextEntry, "to")
      },
      {
        id: "delete",
        label: "Delete",
        onClick: () => onDelete(contextEntry)
      }
    );

    return actions;
  }, [actionsBusy, contextEntry, onBackup, onCompress, onCopy, onCut, onDelete, onExtract, onOpen, onPinFolder, onRename]);

  // Menu for a right click on the empty area, where no entry is selected. Paste appears
  // when the clipboard holds something; the create actions need a selected storage.
  const backgroundActions = useMemo(() => {
    const actions: ContextMenuAction[] = [];
    if (onPaste) {
      actions.push({
        id: "paste",
        label: "Paste",
        onClick: onPaste
      });
    }
    if (onCreateFolder && onCreateFile) {
      actions.push(
        {
          id: "new-folder",
          label: "New folder",
          onClick: onCreateFolder
        },
        {
          id: "new-file",
          label: "New file",
          onClick: onCreateFile
        }
      );
    }
    return actions;
  }, [onCreateFolder, onCreateFile, onPaste]);

  const showColumn = (column: DetailsColumn): boolean => !hiddenColumns.includes(column);
  // Gutter, name, the visible optional columns, and actions.
  const columnCount = 3 + OPTIONAL_COLUMNS.filter(showColumn).length;

  const sortHeader = (key: SortKey, label: string): JSX.Element => (
    <th className="px-2 py-2 md:px-3" aria-sort={sortKey === key ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className="inline-flex items-center gap-1 uppercase" onClick={() => onSortHeader(key)}>
        {label}
        {sortKey === key ? <span aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span> : null}
      </button>
    </th>
  );

  // The arrow toggles the group; the label selects every item in it.
  const groupHeaderContent = (group: EntryGroup): JSX.Element => {
    const collapsed = collapsedGroups.has(group.id);
    return (
      <div className="flex items-center gap-2 px-1 py-1 text-sm">
        <button
          type="button"
          className="ui-border rounded border px-1.5 text-xs"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${group.label}`}
          onClick={() => onToggleGroup(group.id)}
        >
          {collapsed ? "▸" : "▾"}
        </button>
        <button type="button" className="font-semibold" onClick={() => onSelectGroup(group.items.map((item) => item.path))}>
          {group.label}
        </button>
        <span className="ui-muted text-xs">({group.items.length})</span>
      </div>
    );
  };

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
      {backgroundAnchor && backgroundActions.length > 0 ? (
        <MenuOverlay
          anchor={backgroundAnchor}
          actions={backgroundActions}
          onClose={() => setBackgroundAnchor(null)}
        />
      ) : null}
      <div
        ref={scrollRef}
        className="ui-panel ui-border explorer-scroll min-h-0 flex-1 overflow-auto overscroll-contain rounded-2xl border"
        tabIndex={0}
        aria-label="File list"
        data-selecting={selectionActive ? "true" : undefined}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          onBodyPointerDown(event);
          onContainerPointerDown(event);
        }}
        onPointerMove={(event) => {
          onBodyPointerMove(event);
          onContainerPointerMove(event);
        }}
        onPointerOver={onBodyPointerOver}
        onPointerUp={() => {
          endPointerInteraction();
          endRubberBand();
        }}
        onPointerCancel={() => {
          endPointerInteraction();
          endRubberBand();
        }}
        onClick={onBodyClick}
        onDoubleClick={onBodyDoubleClick}
        onContextMenu={onBodyContextMenu}
      >
        {band ? (
          <div
            className="explorer-band pointer-events-none fixed z-40 rounded-sm"
            style={{ left: band.left, top: band.top, width: band.width, height: band.height }}
          />
        ) : null}
        {viewMode === "details" ? (
        <table
          className="explorer-table min-w-[760px] w-full text-sm"
          role="grid"
          aria-multiselectable="true"
        >
          <thead className="explorer-head ui-surface ui-muted sticky top-0 z-10 text-left text-xs uppercase">
            <tr>
              <th className="w-11 px-0" aria-label="Select" />
              {sortHeader("name", "Name")}
              {showColumn("type") ? sortHeader("type", "Type") : null}
              {showColumn("size") ? sortHeader("size", "Size") : null}
              {showColumn("modified") ? sortHeader("modified", "Modified") : null}
              {showColumn("storage") ? <th className="px-2 py-2 md:px-3">Storage</th> : null}
              {showColumn("path") ? <th className="px-2 py-2 md:px-3">Path</th> : null}
              <th className="px-2 py-2 text-right md:px-3">
                <span className="inline-flex items-center justify-end gap-1">
                  Actions
                  {selectedPaths.length > 0 ? (
                    <span className="flex h-4 items-center rounded-full bg-primary px-2 text-[10px] font-semibold text-primary-contrast">
                      {selectedPaths.length}
                    </span>
                  ) : null}
                  {activeActionsCount > 0 ? (
                    <span className="flex h-4 items-center rounded-full bg-warning px-2 text-[10px] font-semibold text-primary-contrast">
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
                <td className="ui-muted px-3 py-4" colSpan={columnCount}>
                  Loading...
                </td>
              </tr>
            ) : null}

            {!loading && error ? (
              <tr>
                <td className="px-3 py-4" colSpan={columnCount}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-danger">{error}</span>
                    <button className="btn btn-secondary btn-sm" onClick={onRetry}>
                      Retry
                    </button>
                  </div>
                </td>
              </tr>
            ) : null}

            {!loading && !error && entries.length === 0 ? (
              <tr>
                <td className="ui-muted px-3 py-4" colSpan={columnCount}>
                  This folder is empty
                </td>
              </tr>
            ) : null}

            {!loading && onNavigateUp ? (
              <tr role="row" data-up aria-label="Go up one folder" className="explorer-row select-none ui-row-hover">
                <td role="gridcell" className="w-11 px-0" />
                <td role="gridcell" data-name colSpan={columnCount - 1} className="px-2 py-2 md:px-3">
                  <span className="flex items-center gap-2">
                    <ArrowUpIcon className="h-4 w-4" aria-hidden="true" />
                    <span>..</span>
                  </span>
                </td>
              </tr>
            ) : null}

            {!loading
              ? groups.map((group) => (
                  <Fragment key={group.id}>
                    {groupBy !== "none" ? (
                      <tr data-group className="explorer-group-row">
                        <td colSpan={columnCount} className="px-2">
                          {groupHeaderContent(group)}
                        </td>
                      </tr>
                    ) : null}
                    {collapsedGroups.has(group.id)
                      ? null
                      : group.items.map((entry) => (
                  <tr
                    key={entry.path}
                    role="row"
                    data-path={entry.path}
                    aria-selected={selectedSet.has(entry.path)}
                    className={[
                      "explorer-row select-none",
                      selectedSet.has(entry.path) ? "" : "ui-row-hover",
                      focusedPath === entry.path ? "explorer-row-focused" : "",
                      cutPath === entry.path ? "opacity-50" : ""
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <td role="gridcell" data-gutter className="w-11 px-0">
                      <div className="flex h-11 items-center justify-center">
                        <input
                          type="checkbox"
                          className="explorer-check h-5 w-5 cursor-pointer"
                          style={{ accentColor: "var(--primary)" }}
                          checked={selectedSet.has(entry.path)}
                          onChange={() => undefined}
                          onMouseDown={(event) => event.preventDefault()}
                          aria-label={`Select ${entry.name}`}
                          tabIndex={-1}
                        />
                      </div>
                    </td>
                    <td role="gridcell" data-name className="px-2 py-2 md:px-3">
                      <span className="flex items-center gap-2">
                        {entry.type === "folder" ? (
                          <FolderIcon className="h-4 w-4" />
                        ) : (
                          <FileIcon className="h-4 w-4" />
                        )}
                        <span>{entry.name}</span>
                      </span>
                    </td>
                    {showColumn("type") ? <td role="gridcell" className="px-2 py-2 md:px-3">{entry.type}</td> : null}
                    {showColumn("size") ? (
                      <td role="gridcell" className="px-2 py-2 md:px-3">
                        {entry.sizeBytes !== null
                          ? formatBytes(entry.sizeBytes)
                          : unavailableSizeKeys.has(`${entry.storageId}:${entry.path}`)
                            ? "-"
                            : "Calculating..."}
                      </td>
                    ) : null}
                    {showColumn("modified") ? (
                      <td role="gridcell" className="px-2 py-2 md:px-3">{entry.modifiedAt ? new Date(entry.modifiedAt).toLocaleString() : "-"}</td>
                    ) : null}
                    {showColumn("storage") ? (
                      <td role="gridcell" className="px-2 py-2 md:px-3">{storageName(entry.storageId)}</td>
                    ) : null}
                    {showColumn("path") ? (
                      <td role="gridcell" className="break-all px-2 py-2 md:px-3">{entry.path}</td>
                    ) : null}
                    <td role="gridcell" data-actions className="px-2 py-2 text-right md:px-3">
                      <div className="flex justify-end gap-1">
                        {entry.type === "folder" ? (
                          <button
                            className="btn btn-secondary btn-icon btn-sm"
                            onClick={() => onPinFolder(entry)}
                            disabled={actionsBusy}
                            title="Pin folder"
                            aria-label={`Pin folder ${entry.name}`}
                          >
                            <PinIcon className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                        <button
                          className="btn btn-danger btn-icon btn-sm"
                          onClick={() => onDelete(entry)}
                          disabled={actionsBusy}
                          title="Delete"
                          aria-label={`Delete ${entry.name}`}
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                  </Fragment>
                ))
              : null}
          </tbody>
        </table>
        ) : (
          <div
            className="explorer-flow p-2"
            role="listbox"
            aria-multiselectable="true"
            style={{ "--icon-size": `${iconSize}px` } as CSSProperties}
          >
            {loading ? <p className="ui-muted px-3 py-4">Loading...</p> : null}
            {!loading && error ? (
              <div className="flex items-center justify-between gap-3 px-3 py-4">
                <span className="text-sm text-danger">{error}</span>
                <button className="btn btn-secondary btn-sm" onClick={onRetry}>
                  Retry
                </button>
              </div>
            ) : null}
            {!loading && !error && entries.length === 0 ? (
              <p className="ui-muted px-3 py-4">This folder is empty</p>
            ) : null}
            {!loading
              ? groups.map((group) => (
                  <Fragment key={group.id}>
                    {groupBy !== "none" ? (
                      <div data-group className="explorer-group-row">
                        {groupHeaderContent(group)}
                      </div>
                    ) : null}
                    {collapsedGroups.has(group.id) ? null : (
                      <div className={`explorer-mode-${viewMode}`}>
                        {group.items.map((entry) => {
                  const selected = selectedSet.has(entry.path);
                  const sizeText =
                    entry.sizeBytes !== null
                      ? formatBytes(entry.sizeBytes)
                      : unavailableSizeKeys.has(`${entry.storageId}:${entry.path}`)
                        ? "-"
                        : "Calculating...";
                  const meta = [
                    entry.type,
                    sizeText,
                    entry.modifiedAt ? new Date(entry.modifiedAt).toLocaleString() : null
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <div
                      key={entry.path}
                      role="option"
                      aria-selected={selected}
                      data-path={entry.path}
                      className={[
                        "explorer-row explorer-item",
                        selected ? "" : "ui-row-hover",
                        focusedPath === entry.path ? "explorer-row-focused" : "",
                        cutPath === entry.path ? "opacity-50" : ""
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <span data-gutter className="explorer-item-check">
                        <input
                          type="checkbox"
                          className="explorer-check h-5 w-5 cursor-pointer"
                          style={{ accentColor: "var(--primary)" }}
                          checked={selected}
                          onChange={() => undefined}
                          onMouseDown={(event) => event.preventDefault()}
                          aria-label={`Select ${entry.name}`}
                          tabIndex={-1}
                        />
                      </span>
                      <span data-name className="explorer-item-body">
                        <span className="explorer-item-icon-wrap">
                          {entry.type === "folder" ? (
                            <FolderIcon className="explorer-item-icon" />
                          ) : (
                            <FileIcon className="explorer-item-icon" />
                          )}
                        </span>
                        <span className="explorer-item-text">
                          <span className="explorer-item-name">{entry.name}</span>
                          <span className="explorer-item-meta ui-muted text-xs">{meta}</span>
                        </span>
                      </span>
                    </div>
                  );
                        })}
                      </div>
                    )}
                  </Fragment>
                ))
              : null}
          </div>
        )}
      </div>
    </ContextMenu>
  );
};
