import type { DetailsColumn, GroupBy, SortDir, SortKey, TabState, ViewMode } from "@mfm/shared";

export const VIEW_MODES: { id: ViewMode; label: string }[] = [
  { id: "details", label: "Details" },
  { id: "list", label: "List" },
  { id: "small", label: "Small icons" },
  { id: "medium", label: "Medium icons" },
  { id: "large", label: "Large icons" },
  { id: "xlarge", label: "Extra large icons" },
  { id: "tiles", label: "Tiles" },
  { id: "content", label: "Content" }
];

export const DEFAULT_VIEW_MODE: ViewMode = "details";

// Icon sizes in px for the icon modes. Small is fixed; the others start at these values and the zoom slider changes them.
export const ICON_SIZES: Partial<Record<ViewMode, number>> = {
  small: 16,
  medium: 48,
  large: 96,
  xlarge: 192
};

export const ZOOM_MIN = 32;
export const ZOOM_MAX = 256;

// Zoom is continuous only for the three scalable icon modes. The slider picks the mode by size, like Windows.
export const isZoomableMode = (mode: ViewMode): boolean => mode === "medium" || mode === "large" || mode === "xlarge";

export const modeForIconSize = (size: number): ViewMode => {
  if (size < 72) return "medium";
  if (size < 144) return "large";
  return "xlarge";
};

export const clampIconSize = (size: number): number => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(size)));

export const isIconMode = (mode: ViewMode): boolean => mode !== "details" && mode !== "tiles" && mode !== "content";

// Settings saved by older builds: "list" was the table, now Details; "grid" becomes Large icons.
export const migrateViewMode = (value: unknown): ViewMode => {
  if (value === "grid") return "large";
  if (value === "list") return "details";
  return VIEW_MODES.some((mode) => mode.id === value) ? (value as ViewMode) : DEFAULT_VIEW_MODE;
};

export interface FolderView {
  mode: ViewMode;
  iconSize?: number;
  sortKey?: SortKey;
  sortDir?: SortDir;
  groupBy?: GroupBy;
  hiddenColumns?: DetailsColumn[];
}

const SORT_KEYS: SortKey[] = ["name", "type", "size", "modified"];
const GROUP_KEYS: GroupBy[] = ["none", "name", "type", "size", "modified"];
const COLUMNS: DetailsColumn[] = ["type", "size", "modified", "storage", "path"];

const FOLDER_VIEW_KEY = "mfm_folder_views_v1";

const readFolderViews = (): Record<string, FolderView> => {
  try {
    const parsed = JSON.parse(localStorage.getItem(FOLDER_VIEW_KEY) ?? "{}") as Record<string, FolderView>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

const folderKey = (storageId: string, path: string): string => `${storageId}:${path}`;

// Each folder remembers its own view. Folders without a saved view use the default mode.
export const loadFolderView = (storageId: string, path: string): FolderView | null => {
  const saved = readFolderViews()[folderKey(storageId, path)];
  if (!saved) return null;
  return {
    mode: migrateViewMode(saved.mode),
    iconSize: typeof saved.iconSize === "number" ? saved.iconSize : undefined,
    sortKey: SORT_KEYS.find((key) => key === saved.sortKey),
    sortDir: saved.sortDir === "desc" ? "desc" : saved.sortDir === "asc" ? "asc" : undefined,
    groupBy: GROUP_KEYS.find((key) => key === saved.groupBy),
    hiddenColumns: Array.isArray(saved.hiddenColumns)
      ? saved.hiddenColumns.filter((column): column is DetailsColumn => COLUMNS.includes(column))
      : undefined
  };
};

// Tab fields for a folder. Missing values stay undefined so sort, group and columns never carry over from the previous folder.
export const layoutFromView = (view: FolderView | null): Pick<TabState, "viewMode" | "iconSize" | "sortKey" | "sortDir" | "groupBy" | "hiddenColumns"> => ({
  viewMode: view?.mode ?? DEFAULT_VIEW_MODE,
  iconSize: view?.iconSize,
  sortKey: view?.sortKey,
  sortDir: view?.sortDir,
  groupBy: view?.groupBy,
  hiddenColumns: view?.hiddenColumns
});

export const saveFolderView = (storageId: string, path: string, view: FolderView): void => {
  const all = readFolderViews();
  all[folderKey(storageId, path)] = view;
  localStorage.setItem(FOLDER_VIEW_KEY, JSON.stringify(all));
};
