import { useEffect, useRef, useState } from "react";
import type { OnlyOfficeConfig } from "../../lib/api";

interface DocsAPINamespace {
  DocEditor: new (elementId: string, config: Record<string, unknown>) => { destroyEditor?: () => void };
}

declare global {
  interface Window {
    DocsAPI?: DocsAPINamespace;
  }
}

// The Document Server serves its own api.js, so loading it from there is not a CDN dependency.
let apiScriptPromise: Promise<void> | null = null;
const loadApiScript = (src: string): Promise<void> => {
  if (!apiScriptPromise) {
    apiScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        apiScriptPromise = null;
        reject(new Error("Could not load the OnlyOffice editor from the Document Server"));
      };
      document.head.appendChild(script);
    });
  }
  return apiScriptPromise;
};

interface OnlyOfficeViewerProps {
  docServer: string;
  config: Record<string, unknown>;
}

// Mounts an OnlyOffice Docs editor into the modal. The editor replaces the div's content, so the
// div needs a stable id for the lifetime of the component.
export const OnlyOfficeViewer = ({ docServer, config }: OnlyOfficeViewerProps): JSX.Element => {
  const [elementId] = useState(() => `onlyoffice-${Math.random().toString(36).slice(2)}`);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // The editor object keeps a WebSocket open; drop it when the modal closes or the file changes.
  const editorRef = useRef<{ destroyEditor?: () => void } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);

    loadApiScript(`${docServer.replace(/\/+$/, "")}/web-apps/apps/api/documents/api.js`)
      .then(() => {
        if (cancelled || !containerRef.current || !window.DocsAPI) {
          return;
        }
        containerRef.current.id = elementId;
        try {
          editorRef.current = new window.DocsAPI.DocEditor(elementId, {
            width: "100%",
            height: "100%",
            ...config
          });
        } catch {
          if (!cancelled) {
            setError("The OnlyOffice editor failed to start. Check that the Document Server is running.");
          }
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Could not load the OnlyOffice editor");
        }
      });

    return () => {
      cancelled = true;
      editorRef.current?.destroyEditor?.();
      editorRef.current = null;
    };
  }, [docServer, config, elementId]);

  if (error) {
    return <p className="text-sm text-muted">{error}</p>;
  }
  return <div ref={containerRef} className="h-[75vh] w-full rounded-lg border" />;
};
