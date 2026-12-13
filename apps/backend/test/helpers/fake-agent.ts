import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export const FAKE_AGENT_TOKEN = "0123456789abcdef0123456789abcdef";

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  authorization: string | undefined;
  body: Buffer;
}

export interface FakeAgent {
  port: number;
  requests: RecordedRequest[];
  files: Map<string, Buffer>;
  close(): Promise<void>;
}

const sendJson = (res: ServerResponse, status: number, value: unknown): void => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
};

const readBody = async (req: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
};

// Minimal stand-in for fm-agent. It follows the same routes and error shapes as agent/internal/server.
export const startFakeAgent = async (): Promise<FakeAgent> => {
  const requests: RecordedRequest[] = [];
  const files = new Map<string, Buffer>();

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const body = await readBody(req);
    const url = new URL(req.url ?? "/", "http://agent.test");
    requests.push({
      method: req.method ?? "",
      path: url.pathname,
      query: url.searchParams,
      authorization: req.headers.authorization,
      body
    });

    if (req.headers.authorization !== `Bearer ${FAKE_AGENT_TOKEN}`) {
      return sendJson(res, 401, { code: "AUTH_FAILED", message: "missing or invalid bearer token" });
    }
    if (url.searchParams.get("root") !== null && url.searchParams.get("root") !== "/srv/data") {
      return sendJson(res, 404, { code: "ROOT_NOT_FOUND", message: "agent has no root /other; configured roots: /srv/data" });
    }

    const path = url.searchParams.get("path") ?? "/";
    const route = `${req.method} ${url.pathname}`;
    switch (route) {
      case "GET /v1/health":
        return sendJson(res, 200, { status: "ok", version: "fake" });
      case "GET /v1/fs/list":
        if (path === "/secret") {
          return sendJson(res, 403, { code: "PERMISSION_DENIED", message: "root is read-only" });
        }
        return sendJson(res, 200, [
          { path: "/a.txt", name: "a.txt", type: "file", sizeBytes: 5, modifiedAt: "2024-01-01T10:00:00Z" },
          { path: "/docs", name: "docs", type: "folder", sizeBytes: 0, modifiedAt: "2024-01-01T10:00:00Z" }
        ]);
      case "PUT /v1/fs/write":
        files.set(path, body);
        res.writeHead(204).end();
        return;
      case "GET /v1/fs/read": {
        const data = files.get(path);
        if (!data) {
          return sendJson(res, 404, { code: "PATH_NOT_FOUND", message: `open ${path}: no such file or directory` });
        }
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(data);
        return;
      }
      case "POST /v1/fs/copy": {
        const transfer = JSON.parse(body.toString("utf8")) as { from: string; to: string };
        if (transfer.to === "/taken") {
          return sendJson(res, 409, { code: "ALREADY_EXISTS", message: `copy ${transfer.to}: file already exists` });
        }
        res.writeHead(204).end();
        return;
      }
      case "GET /v1/fs/usage":
        return sendJson(res, 200, { totalBytes: 100, usedBytes: 40, freeBytes: 60 });
      case "GET /v1/fs/size":
        return sendJson(res, 200, { sizeBytes: 42 });
      case "GET /v1/fs/search":
        return sendJson(res, 200, [{ path: "/a.txt", name: "a.txt", type: "file", sizeBytes: 5, modifiedAt: "2024-01-01T10:00:00Z" }]);
      case "GET /v1/drives":
        return sendJson(res, 200, [{ mountPath: "/mnt/usb", fsType: "ext4", totalBytes: 200, usedBytes: 50, freeBytes: 150 }]);
      default:
        res.writeHead(204).end();
        return;
    }
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      sendJson(res, 500, { code: "INTERNAL", message: String(error) });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    port,
    requests,
    files,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  };
};
