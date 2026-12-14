import type { StorageConfig, TabState } from "@mfm/shared";

// Titles written by older builds, which never updated after navigation. They are dropped on restore.
const LEGACY_TITLES = new Set(["New Tab", "New Tab (copy)", "undefined (copy)"]);

export const folderNameOf = (path: string): string => path.split("/").filter(Boolean).pop() ?? "";

// Automatic title: "storage · folder", or the storage name at the root.
export const tabAutoTitle = (tab: TabState, storage: StorageConfig | undefined): string => {
  if (!storage) {
    return tab.storageId ? "Select a storage" : "New Tab";
  }
  const folder = folderNameOf(tab.currentPath);
  return folder ? `${storage.name} · ${folder}` : storage.name;
};

// A manual title stops automatic updates. Without one, the automatic title is shown.
export const tabTitle = (tab: TabState, storage: StorageConfig | undefined): string =>
  tab.title?.trim() || tabAutoTitle(tab, storage);

export const tabTooltip = (tab: TabState, storage: StorageConfig | undefined): string =>
  storage ? `${storage.name} · ${tab.currentPath}` : "Select a storage";

// Browser document title: "Movies · nas-1 · MFileManager".
export const documentTitle = (tab: TabState | null, storage: StorageConfig | undefined, appName: string): string => {
  if (!tab) {
    return appName;
  }
  const primary = tab.title?.trim() || folderNameOf(tab.currentPath);
  return [primary, storage?.name, appName].filter((part): part is string => Boolean(part)).join(" · ");
};

// Keeps the start and the end of a long title, so the end of a folder name stays visible.
export const middleTruncate = (text: string, max: number): string => {
  if (text.length <= max) {
    return text;
  }
  const keepEnd = Math.ceil((max - 1) * 0.6);
  const keepStart = max - 1 - keepEnd;
  return `${text.slice(0, keepStart)}…${text.slice(text.length - keepEnd)}`;
};

// Restored tabs keep their location and only a real custom title.
export const sanitizeRestoredTitle = (title: unknown): string | undefined => {
  if (typeof title !== "string") {
    return undefined;
  }
  const trimmed = title.trim();
  return trimmed && !LEGACY_TITLES.has(trimmed) ? trimmed : undefined;
};
