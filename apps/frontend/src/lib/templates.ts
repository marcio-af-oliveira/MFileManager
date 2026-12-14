import type { FileSystemEntry } from "@mfm/shared";
import type { FolderView } from "./views";

export type TemplateId = "general" | "documents" | "pictures" | "videos" | "music" | "downloads";

export const TEMPLATES: { id: TemplateId; label: string; view: FolderView }[] = [
  {
    id: "general",
    label: "General items",
    view: { mode: "details", sortKey: "name", sortDir: "asc", groupBy: "none", hiddenColumns: [] }
  },
  {
    id: "documents",
    label: "Documents",
    view: { mode: "details", sortKey: "name", sortDir: "asc", groupBy: "none", hiddenColumns: ["size", "storage", "path"] }
  },
  {
    id: "pictures",
    label: "Pictures",
    view: { mode: "large", iconSize: 96, sortKey: "modified", sortDir: "desc", groupBy: "none", hiddenColumns: [] }
  },
  {
    id: "videos",
    label: "Videos",
    view: { mode: "large", iconSize: 96, sortKey: "name", sortDir: "asc", groupBy: "none", hiddenColumns: [] }
  },
  {
    id: "music",
    label: "Music",
    view: { mode: "details", sortKey: "name", sortDir: "asc", groupBy: "none", hiddenColumns: ["storage", "path"] }
  },
  {
    id: "downloads",
    label: "Downloads",
    view: { mode: "details", sortKey: "modified", sortDir: "desc", groupBy: "modified", hiddenColumns: ["storage", "path"] }
  }
];

const CATEGORIES: { id: TemplateId; extensions: Set<string> }[] = [
  {
    id: "pictures",
    extensions: new Set(["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "svg", "tif", "tiff", "avif"])
  },
  { id: "videos", extensions: new Set(["mp4", "mkv", "mov", "avi", "webm", "m4v", "wmv"]) },
  { id: "music", extensions: new Set(["mp3", "flac", "wav", "ogg", "m4a", "aac", "opus", "wma"]) },
  {
    id: "documents",
    extensions: new Set(["pdf", "doc", "docx", "odt", "rtf", "txt", "md", "xls", "xlsx", "ods", "ppt", "pptx", "odp", "csv"])
  }
];

// A folder named Downloads uses its template. Otherwise a template applies when more than 60% of the files belong to it.
export const detectTemplate = (folderPath: string, entries: FileSystemEntry[]): TemplateId => {
  const folderName = folderPath.split("/").filter(Boolean).pop()?.toLowerCase() ?? "";
  if (folderName === "downloads") {
    return "downloads";
  }

  const files = entries.filter((entry) => entry.type === "file");
  if (files.length === 0) {
    return "general";
  }

  const counts = new Map<TemplateId, number>();
  for (const file of files) {
    const dot = file.name.lastIndexOf(".");
    const extension = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : "";
    const category = CATEGORIES.find((item) => item.extensions.has(extension));
    if (category) {
      counts.set(category.id, (counts.get(category.id) ?? 0) + 1);
    }
  }

  for (const [id, count] of counts) {
    if (count / files.length > 0.6) {
      return id;
    }
  }
  return "general";
};

export const templateView = (id: TemplateId): FolderView =>
  TEMPLATES.find((template) => template.id === id)?.view ?? TEMPLATES[0].view;
