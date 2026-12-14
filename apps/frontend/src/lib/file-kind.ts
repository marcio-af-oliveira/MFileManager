export type ViewerKind = "image" | "video" | "text" | "pdf" | "word" | "spreadsheet" | "presentation" | "other";

// Matches the archive types the backend extract endpoint supports. Kept in sync with routes/fs.ts.
export const isArchiveName = (name: string): boolean =>
  /\.(zip|7z|rar|tar|tgz|tar\.gz|tbz2|tar\.bz2|txz|tar\.xz|gz|bz2|xz)$/i.test(name);

// Extensions the browser can display directly. Images without browser support (for example .heic) fall back to a download link.
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "svg"]);
// Every common video container opens the player; codec support is up to the browser, and the viewer
// shows a download hint when the browser cannot decode the stream.
const VIDEO_EXTENSIONS = new Set([
  "mp4", "m4v", "webm", "ogv", "mov", "qt", "3gp", "3g2", "3gpp", "3gpp2", "mkv", "mk3d", "mks",
  "avi", "wmv", "asf", "flv", "f4v", "mpg", "mpeg", "mpe", "m1v", "m2v", "mpv", "mp2",
  "m2ts", "mts", "m2t", "ts", "vob", "ogm", "rm", "rmvb", "divx", "amv", "mxf", "ivf", "h264", "h265", "hevc"
]);
// Rendered in the app: PDF with pdf.js, Word (.docx) with mammoth, and Excel (.xlsx) with read-excel-file.
// With an OnlyOffice Document Server configured, all Office formats and PDF go to the OnlyOffice viewer instead.
const WORD_EXTENSIONS = new Set(["docx", "doc", "odt", "rtf", "epub"]);
const SPREADSHEET_EXTENSIONS = new Set(["xlsx", "xls", "ods"]);
const PRESENTATION_EXTENSIONS = new Set(["pptx", "ppt", "odp", "ppsx"]);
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
  if (PRESENTATION_EXTENSIONS.has(extension)) return "presentation";
  if (TEXT_EXTENSIONS.has(extension)) return "text";
  return "other";
};
