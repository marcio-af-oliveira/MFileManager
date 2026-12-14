export type ViewerKind = "image" | "video" | "text" | "pdf" | "word" | "spreadsheet" | "other";

// Extensions the browser can display directly. Other formats (for example .mkv) fall back to a download link.
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "svg"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "m4v", "webm", "ogv", "mov"]);
// Rendered in the app: PDF with pdf.js, Word (.docx) with mammoth, and Excel (.xlsx) with read-excel-file.
const WORD_EXTENSIONS = new Set(["docx"]);
const SPREADSHEET_EXTENSIONS = new Set(["xlsx"]);
const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "log", "csv", "tsv", "json", "xml", "yaml", "yml", "toml", "ini", "conf", "cfg", "env",
  "html", "htm", "css", "scss", "js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "rb", "php", "java", "kt", "go", "rs",
  "c", "h", "cpp", "hpp", "cs", "sh", "bash", "ps1", "sql", "rst", "tex", "srt", "vtt"
]);

export const viewerKindFor = (name: string): ViewerKind => {
  const dot = name.lastIndexOf(".");
  if (dot < 0) {
    return "other";
  }
  const extension = name.slice(dot + 1).toLowerCase();
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (VIDEO_EXTENSIONS.has(extension)) return "video";
  if (extension === "pdf") return "pdf";
  if (WORD_EXTENSIONS.has(extension)) return "word";
  if (SPREADSHEET_EXTENSIONS.has(extension)) return "spreadsheet";
  if (TEXT_EXTENSIONS.has(extension)) return "text";
  return "other";
};
