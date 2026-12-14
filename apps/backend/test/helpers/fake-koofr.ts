import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { posix } from "node:path";

export const FAKE_KOOFR_EMAIL = "alice@example.test";
export const FAKE_KOOFR_APP_PASSWORD = "app-pass-123";

interface Node {
  type: "file" | "dir";
  data: Buffer;
  modified: number;
}

export interface FakeKoofrOptions {
  // Maximum bytes the primary mount may hold. Uploads beyond it get HTTP 507.
  quotaBytes?: number;
}

export interface FakeKoofr {
  baseUrl: string;
  host: string;
  requests: string[];
  // Next `count` API calls answer 429 with Retry-After: 0.
  rateLimitNext(count: number): void;
  close(): Promise<void>;
}

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

const sendError = (res: ServerResponse, status: number, code: string, message: string): void =>
  sendJson(res, status, { error: { code, message }, requestId: "fake-request" });

const readBody = (req: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("error", reject);
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });

const subtreeKeys = (tree: Map<string, Node>, root: string): string[] =>
  [...tree.keys()].filter((key) => key === root || key.startsWith(root === "/" ? "/" : `${root}/`));

const toFilesFile = (name: string, node: Node) => ({
  name,
  type: node.type,
  size: node.type === "dir" ? 0 : node.data.length,
  modified: node.modified,
  contentType: node.type === "dir" ? "" : "application/octet-stream",
  hash: "",
  tags: []
});

export const startFakeKoofr = async (options: FakeKoofrOptions = {}): Promise<FakeKoofr> => {
  const mounts = [
    { id: "m-primary", name: "Primary storage", isPrimary: true, spaceTotal: 1024, spaceUsed: 256, canWrite: true, online: true, overQuota: false },
    { id: "m-linked", name: "Dropbox", isPrimary: false, canWrite: true, online: true, overQuota: false }
  ];
  const trees = new Map<string, Map<string, Node>>();
  for (const mount of mounts) {
    trees.set(mount.id, new Map<string, Node>([["/", { type: "dir", data: Buffer.alloc(0), modified: 0 }]]));
  }
  const requests: string[] = [];
  let rateLimitLeft = 0;

  const expectedAuth = `Basic ${Buffer.from(`${FAKE_KOOFR_EMAIL}:${FAKE_KOOFR_APP_PASSWORD}`).toString("base64")}`;

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // Absolute-form targets (used when the client talks through an HTTP proxy) are accepted too.
    const url = new URL(req.url ?? "/", "http://fake.koofr");
    const pathname = url.pathname;
    const method = req.method ?? "GET";
    requests.push(`${method} ${pathname}`);

    if (rateLimitLeft > 0) {
      rateLimitLeft -= 1;
      res.writeHead(429, { "Retry-After": "0", "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "LimitExceeded", message: "slow down" } }));
      return;
    }

    if (req.headers.authorization !== expectedAuth) {
      sendError(res, 401, "Unauthorized", "Unauthorized");
      return;
    }

    if (method === "GET" && pathname === "/api/v2.1/places") {
      sendJson(res, 200, { places: mounts });
      return;
    }

    const mountInfo = /^\/api\/v2\.1\/mounts\/([^/]+)$/.exec(pathname);
    if (mountInfo && method === "GET") {
      const mount = mounts.find((candidate) => candidate.id === mountInfo[1]);
      if (!mount) {
        sendError(res, 404, "NotFound", "Mount not found");
        return;
      }
      sendJson(res, 200, mount);
      return;
    }

    const contentMatch = /^\/content\/api\/v2\.1\/mounts\/([^/]+)\/files\/(get|put)$/.exec(pathname);
    const filesMatch = /^\/api\/v2\.1\/mounts\/([^/]+)\/files\/(list|info|folder|move|copy|remove)$/.exec(pathname);
    const match = contentMatch ?? filesMatch;
    if (!match) {
      sendError(res, 404, "NotFound", `No route for ${method} ${pathname}`);
      return;
    }

    const tree = trees.get(match[1]);
    if (!tree) {
      sendError(res, 404, "NotFound", "Mount not found");
      return;
    }
    const operation = match[2];
    const path = posix.normalize(url.searchParams.get("path") ?? "/");
    const children = (dir: string) => [...tree.entries()].filter(([key]) => key !== dir && posix.dirname(key) === dir);

    if (contentMatch && operation === "get" && method === "GET") {
      const node = tree.get(path);
      if (!node || node.type !== "file") {
        sendError(res, 404, "NotFound", "File not found");
        return;
      }
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(node.data);
      return;
    }

    if (contentMatch && operation === "put" && method === "POST") {
      // For put, `path` is the destination folder and `filename` names the file inside it.
      const data = await readBody(req);
      const target = posix.join(path, url.searchParams.get("filename") ?? "");
      const existing = tree.get(target);
      if (tree.get(path)?.type !== "dir") {
        sendError(res, 404, "NotFound", "Parent folder not found");
        return;
      }
      if (existing && url.searchParams.get("overwrite") !== "true") {
        sendError(res, 409, "Conflict", "File exists");
        return;
      }
      const usedOthers = [...tree.entries()]
        .filter(([key, node]) => key !== target && node.type === "file")
        .reduce((sum, [, node]) => sum + node.data.length, 0);
      if (options.quotaBytes !== undefined && usedOthers + data.length > options.quotaBytes) {
        sendError(res, 507, "QuotaExceeded", "Not enough free space");
        return;
      }
      tree.set(target, { type: "file", data, modified: Date.now() });
      sendJson(res, 200, toFilesFile(posix.basename(target), tree.get(target)!));
      return;
    }

    if (!contentMatch && operation === "list" && method === "GET") {
      const node = tree.get(path);
      if (!node || node.type !== "dir") {
        sendError(res, 404, "NotFound", "Folder not found");
        return;
      }
      sendJson(res, 200, { files: children(path).map(([key, child]) => toFilesFile(posix.basename(key), child)) });
      return;
    }

    if (!contentMatch && operation === "info" && method === "GET") {
      const node = tree.get(path);
      if (!node) {
        sendError(res, 404, "NotFound", "Not found");
        return;
      }
      sendJson(res, 200, toFilesFile(posix.basename(path), node));
      return;
    }

    if (!contentMatch && operation === "folder" && method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8")) as { name: string };
      const target = posix.join(path, body.name);
      if (tree.get(path)?.type !== "dir") {
        sendError(res, 404, "NotFound", "Parent folder not found");
        return;
      }
      if (tree.has(target)) {
        sendError(res, 409, "Conflict", "Folder already exists");
        return;
      }
      tree.set(target, { type: "dir", data: Buffer.alloc(0), modified: Date.now() });
      sendJson(res, 201, toFilesFile(body.name, tree.get(target)!));
      return;
    }

    if (!contentMatch && (operation === "move" || operation === "copy") && method === "PUT") {
      const body = JSON.parse((await readBody(req)).toString("utf8")) as { toMountId: string; toPath: string };
      const destination = posix.normalize(body.toPath);
      if (!tree.has(path)) {
        sendError(res, 404, "NotFound", "Source not found");
        return;
      }
      if (tree.has(destination)) {
        sendError(res, 409, "Conflict", "Destination exists");
        return;
      }
      for (const key of subtreeKeys(tree, path)) {
        const node = tree.get(key)!;
        const target = destination + key.slice(path.length);
        tree.set(target, operation === "copy" ? { ...node, data: Buffer.from(node.data) } : node);
        if (operation === "move") {
          tree.delete(key);
        }
      }
      sendJson(res, 200, {});
      return;
    }

    if (!contentMatch && operation === "remove" && method === "DELETE") {
      if (!tree.has(path) || path === "/") {
        sendError(res, 404, "NotFound", "Not found");
        return;
      }
      for (const key of subtreeKeys(tree, path)) {
        tree.delete(key);
      }
      sendJson(res, 200, {});
      return;
    }

    sendError(res, 405, "MethodNotAllowed", `${method} ${pathname} is not supported`);
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      sendError(res, 500, "Internal", error instanceof Error ? error.message : String(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    requests,
    rateLimitNext(count: number) {
      rateLimitLeft = count;
    },
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  };
};
