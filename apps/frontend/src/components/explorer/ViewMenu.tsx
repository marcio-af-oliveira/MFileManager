import { useEffect, useRef, useState } from "react";
import type { DetailsColumn, GroupBy, SortDir, SortKey, ViewMode } from "@mfm/shared";
import { TEMPLATES, type TemplateId } from "../../lib/templates";
import { VIEW_MODES, ZOOM_MAX, ZOOM_MIN, isZoomableMode } from "../../lib/views";

const SORT_OPTIONS: { id: SortKey; label: string }[] = [
  { id: "name", label: "Name" },
  { id: "type", label: "Type" },
  { id: "size", label: "Size" },
  { id: "modified", label: "Modified" }
];

const GROUP_OPTIONS: { id: GroupBy; label: string }[] = [
  { id: "none", label: "None" },
  { id: "name", label: "Name" },
  { id: "type", label: "Type" },
  { id: "size", label: "Size" },
  { id: "modified", label: "Modified" }
];

const COLUMN_OPTIONS: { id: DetailsColumn; label: string }[] = [
  { id: "type", label: "Type" },
  { id: "size", label: "Size" },
  { id: "modified", label: "Modified" },
  { id: "storage", label: "Storage" },
  { id: "path", label: "Path" }
];

interface ViewMenuProps {
  mode: ViewMode;
  iconSize: number;
  sortKey: SortKey;
  sortDir: SortDir;
  groupBy: GroupBy;
  hiddenColumns: DetailsColumn[];
  onModeChange: (mode: ViewMode) => void;
  onIconSizeChange: (size: number) => void;
  onSortChange: (key: SortKey, dir: SortDir) => void;
  onGroupByChange: (groupBy: GroupBy) => void;
  onToggleColumn: (column: DetailsColumn) => void;
  onApplyTemplate: (id: TemplateId) => void;
}

export const ViewMenu = ({
  mode,
  iconSize,
  sortKey,
  sortDir,
  groupBy,
  hiddenColumns,
  onModeChange,
  onIconSizeChange,
  onSortChange,
  onGroupByChange,
  onToggleColumn,
  onApplyTemplate
}: ViewMenuProps): JSX.Element => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const currentLabel = VIEW_MODES.find((item) => item.id === mode)?.label ?? "Details";

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: globalThis.MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        View: {currentLabel}
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="View"
          className="ui-panel ui-border shadow-pop absolute right-0 z-30 mt-1 max-h-[75vh] w-72 overflow-y-auto rounded-xl border p-2"
        >
          {VIEW_MODES.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="menuitemradio"
              aria-checked={mode === item.id}
              className="ui-row-hover flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-sm"
              onClick={() => onModeChange(item.id)}
            >
              <span>
                <span aria-hidden="true" className="inline-block w-4">
                  {mode === item.id ? "\u2713" : ""}
                </span>
                {item.label}
              </span>
              <kbd className="ui-muted text-xs">Ctrl+Shift+{index + 1}</kbd>
            </button>
          ))}
          {isZoomableMode(mode) ? (
            <label className="mt-2 flex flex-col gap-1 border-t pt-2 text-sm">
              Icon size: {iconSize}px
              <input
                type="range"
                min={ZOOM_MIN}
                max={ZOOM_MAX}
                step={1}
                value={iconSize}
                onChange={(event) => onIconSizeChange(Number(event.target.value))}
              />
            </label>
          ) : null}
          <div className="mt-2 flex flex-col gap-2 border-t pt-2 text-sm">
            <span className="ui-muted text-xs uppercase">Sort and group</span>
            <label className="flex items-center justify-between gap-2">
              Sort by
              <span className="flex gap-1">
                <select
                  className="ui-border rounded border bg-transparent px-1 py-0.5"
                  value={sortKey}
                  onChange={(event) => onSortChange(event.target.value as SortKey, sortDir)}
                >
                  {SORT_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <select
                  className="ui-border rounded border bg-transparent px-1 py-0.5"
                  aria-label="Sort direction"
                  value={sortDir}
                  onChange={(event) => onSortChange(sortKey, event.target.value as SortDir)}
                >
                  <option value="asc">Ascending</option>
                  <option value="desc">Descending</option>
                </select>
              </span>
            </label>
            <label className="flex items-center justify-between gap-2">
              Group by
              <select
                className="ui-border rounded border bg-transparent px-1 py-0.5"
                value={groupBy}
                onChange={(event) => onGroupByChange(event.target.value as GroupBy)}
              >
                {GROUP_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {mode === "details" ? (
              <fieldset className="flex flex-col gap-1">
                <legend className="ui-muted text-xs uppercase">Columns</legend>
                {COLUMN_OPTIONS.map((option) => (
                  <label key={option.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={!hiddenColumns.includes(option.id)}
                      onChange={() => onToggleColumn(option.id)}
                    />
                    {option.label}
                  </label>
                ))}
              </fieldset>
            ) : null}
            <span className="ui-muted text-xs uppercase">Optimize this folder for</span>
            <div className="flex flex-wrap gap-1">
              {TEMPLATES.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  className="ui-border rounded border px-2 py-1 text-xs"
                  onClick={() => onApplyTemplate(template.id)}
                >
                  {template.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
