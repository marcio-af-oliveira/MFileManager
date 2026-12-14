import { useEffect, useRef, useState } from "react";
import DOMPurify from "dompurify";
import mammoth from "mammoth";
import readXlsxFile, { type Sheet } from "read-excel-file/browser";
import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.mjs", import.meta.url).href;

// Spreadsheets are shown up to this many rows per sheet so a very large file cannot freeze the page.
const MAX_SHEET_ROWS = 2000;
const PAGE_RATIO = 1.414;

interface FileBytes {
  data: ArrayBuffer | null;
  error: string | null;
}

// Downloads the file once. The request uses the session cookie, like the text editor does.
const useFileBytes = (url: string): FileBytes => {
  const [state, setState] = useState<FileBytes>({ data: null, error: null });

  useEffect(() => {
    const controller = new AbortController();
    setState({ data: null, error: null });
    fetch(url, { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Failed to load file (HTTP ${response.status})`);
        }
        return response.arrayBuffer();
      })
      .then((data) => setState({ data, error: null }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ data: null, error: error instanceof Error ? error.message : "Failed to load file" });
        }
      });
    return () => controller.abort();
  }, [url]);

  return state;
};

// One PDF page. The canvas is drawn only when the page scrolls near the viewport.
const PdfPage = ({ doc, pageNumber, width }: { doc: PDFDocumentProxy; pageNumber: number; width: number }): JSX.Element => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting ?? false), {
      rootMargin: "400px 0px"
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let task: RenderTask | null = null;
    let cancelled = false;

    void doc.getPage(pageNumber).then((page) => {
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: width / base.width });
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      const context = canvas.getContext("2d");
      if (!context) return;
      task = page.render({ canvasContext: context, canvas, viewport, transform: [dpr, 0, 0, dpr, 0, 0] });
      task.promise.catch(() => undefined);
    });

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [visible, doc, pageNumber, width]);

  return (
    <div ref={wrapRef} className="mx-auto shadow-pop" style={{ minHeight: width * PAGE_RATIO }}>
      <canvas ref={canvasRef} aria-label={`Page ${pageNumber}`} className="block bg-surface" />
    </div>
  );
};

const PdfViewer = ({ data }: { data: ArrayBuffer }): JSX.Element => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const element = hostRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry?.contentRect.width ?? 0) - 16;
      setWidth(Math.min(Math.max(next, 240), 1100));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    // pdf.js takes ownership of the bytes it is given, so pass a copy and keep the original.
    const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) });
    task.promise.then(
      (loaded) => {
        // The loading task owns the document, so its cleanup below also frees a document loaded after unmount.
        if (!cancelled) setDoc(loaded);
      },
      () => {
        if (!cancelled) setError("This PDF could not be opened.");
      }
    );
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [data]);

  if (error) {
    return (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    );
  }

  return (
    <div ref={hostRef} className="max-h-[75vh] overflow-auto rounded-lg bg-bg p-2" aria-label="PDF document">
      {doc ? (
        <div className="flex flex-col gap-3">
          {Array.from({ length: doc.numPages }, (_, index) => (
            <PdfPage key={index + 1} doc={doc} pageNumber={index + 1} width={width} />
          ))}
        </div>
      ) : (
        <p className="p-4 text-sm text-muted">Loading PDF...</p>
      )}
    </div>
  );
};

const WordViewer = ({ data }: { data: ArrayBuffer }): JSX.Element => {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    mammoth.convertToHtml({ arrayBuffer: data }).then(
      (result) => {
        // Document content is untrusted, so the HTML is sanitized before it is shown.
        if (!cancelled) setHtml(DOMPurify.sanitize(result.value));
      },
      () => {
        if (!cancelled) setError("This Word document could not be opened.");
      }
    );
    return () => {
      cancelled = true;
    };
  }, [data]);

  if (error) {
    return (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    );
  }
  if (html === null) {
    return <p className="text-sm text-muted">Loading document...</p>;
  }

  return <article className="doc-preview max-h-[75vh] overflow-auto rounded-lg bg-bg p-6" dangerouslySetInnerHTML={{ __html: html }} />;
};

const formatCell = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toLocaleString();
  return String(value);
};

const SpreadsheetViewer = ({ data }: { data: ArrayBuffer }): JSX.Element => {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    readXlsxFile(new Blob([data])).then(
      (loaded) => {
        if (!cancelled) setSheets(loaded);
      },
      () => {
        if (!cancelled) setError("This spreadsheet could not be opened.");
      }
    );
    return () => {
      cancelled = true;
    };
  }, [data]);

  if (error) {
    return (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    );
  }
  if (sheets === null) {
    return <p className="text-sm text-muted">Loading spreadsheet...</p>;
  }
  if (sheets.length === 0) {
    return <p className="text-sm text-muted">This spreadsheet has no sheets.</p>;
  }

  const sheet = sheets[Math.min(active, sheets.length - 1)];
  const rows = sheet.data.slice(0, MAX_SHEET_ROWS);

  return (
    <div className="flex flex-col gap-3">
      {sheets.length > 1 ? (
        <div role="tablist" aria-label="Sheets" className="flex flex-wrap gap-2">
          {sheets.map((item, index) => (
            <button
              key={item.sheet}
              type="button"
              role="tab"
              aria-selected={index === active}
              className={index === active ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm"}
              onClick={() => setActive(index)}
            >
              {item.sheet}
            </button>
          ))}
        </div>
      ) : null}
      <div className="max-h-[70vh] overflow-auto rounded-lg">
        <table className="explorer-table w-full text-sm">
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex} className="whitespace-nowrap border border-border px-2 py-1">
                    {formatCell(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sheet.data.length > MAX_SHEET_ROWS ? (
        <p className="text-xs text-muted">
          Showing the first {MAX_SHEET_ROWS} of {sheet.data.length} rows. Use Download to see the full sheet.
        </p>
      ) : null}
    </div>
  );
};

interface DocumentViewerProps {
  kind: "pdf" | "word" | "spreadsheet";
  url: string;
}

// Loads a PDF or Office file and renders it in the app. The parent keeps the download link.
export const DocumentViewer = ({ kind, url }: DocumentViewerProps): JSX.Element => {
  const { data, error } = useFileBytes(url);

  if (error) {
    return (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    );
  }
  if (!data) {
    return <p className="text-sm text-muted">Loading...</p>;
  }
  if (kind === "pdf") return <PdfViewer data={data} />;
  if (kind === "word") return <WordViewer data={data} />;
  return <SpreadsheetViewer data={data} />;
};
