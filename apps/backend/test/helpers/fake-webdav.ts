import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

interface FakeNode {
  kind: "dir" | "file";
  data: Buffer;
  modified: Date;
}

export interface FakeWebDavOptions {
  prefix?: string;
  username?: string;
  password?: string;
  // When true, the root folder reports quota-available-bytes (700) and quota-used-bytes (300).
  quota?: boolean;
}

export interface FakeWebDav {
  baseUrl: string;
  close: () => Promise<void>;
}

const normalize = (path: string): string => path.replace(/\/+$/, "") || "/";

const parentOf = (path: string): string | null => {
  if (path === "/") return null;
  return path.slice(0, path.lastIndexOf("/")) || "/";
};

const encodeHref = (prefix: string, path: string, isDir: boolean): string => {
  const encoded = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const base = `${prefix}${encoded}`;
  return isDir && !base.endsWith("/") ? `${base}/` : base;
};

const seedNodes = (): Map<string, FakeNode> => {
  const modified = new Date("2024-03-01T12:00:00Z");
  return new Map<string, FakeNode>([
    ["/", { kind: "dir", data: Buffer.alloc(0), modified }],
    ["/docs", { kind: "dir", data: Buffer.alloc(0), modified }],
    ["/docs/readme.md", { kind: "file", data: Buffer.from("# readme"), modified }],
    ["/hello.txt", { kind: "file", data: Buffer.from("hello world"), modified }],
    ["/a b.txt", { kind: "file", data: Buffer.from("spaces"), modified }]
  ]);
};

// Minimal WebDAV server with Basic auth, PROPFIND (207 multistatus), GET, PUT, MKCOL, DELETE and MOVE.
// Responses use an `ns0:` prefix so the parser is exercised with non-default namespace prefixes.
export const startFakeWebDav = async (options: FakeWebDavOptions = {}): Promise<FakeWebDav> => {
  const prefix = options.prefix ?? "/dav";
  const expectedAuth = `Basic ${Buffer.from(`${options.username ?? "alice"}:${options.password ?? "secret"}`).toString("base64")}`;
  const nodes = seedNodes();

  const send = (res: ServerResponse, status: number, body?: string | Buffer, headers: Record<string, string> = {}): void => {
    res.writeHead(status, headers);
    res.end(body);
  };

  const entryXml = (path: string, node: FakeNode): string => {
    const isDir = node.kind === "dir";
    const resourceType = isDir ? "<ns0:resourcetype><ns0:collection/></ns0:resourcetype>" : "<ns0:resourcetype/>";
    const size = isDir ? "" : `<ns0:getcontentlength>${node.data.length}</ns0:getcontentlength>`;
    const quota =
      options.quota && path === "/"
        ? "<ns0:quota-available-bytes>700</ns0:quota-available-bytes><ns0:quota-used-bytes>300</ns0:quota-used-bytes>"
        : "";
    return `<ns0:response><ns0:href>${encodeHref(prefix, path, isDir)}</ns0:href><ns0:propstat><ns0:prop>${resourceType}${size}<ns0:getlastmodified>${node.modified.toUTCString()}</ns0:getlastmodified>${quota}</ns0:prop><ns0:status>HTTP/1.1 200 OK</ns0:status></ns0:propstat></ns0:response>`;
  };

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    const body = Buffer.concat(chunks);

    if (req.headers.authorization !== expectedAuth) {
      return send(res, 401, undefined, { "WWW-Authenticate": 'Basic realm="fake"' });
    }

    const url = new URL(req.url ?? "/", "http://fake.local");
    const requestPath = decodeURIComponent(url.pathname);
    if (!requestPath.startsWith(prefix)) {
      return send(res, 404);
    }
    const target = normalize(requestPath.slice(prefix.length));
    const method = req.method ?? "GET";

    if (method === "PROPFIND") {
      const node = nodes.get(target);
      if (!node) return send(res, 404);
      const depth = req.headers.depth === "0" ? "0" : "1";
      let xml = entryXml(target, node);
      if (depth === "1" && node.kind === "dir") {
        for (const [path, child] of nodes) {
          if (path !== target && parentOf(path) === target) {
            xml += entryXml(path, child);
          }
        }
      }
      const document = `<?xml version="1.0" encoding="utf-8"?><ns0:multistatus xmlns:ns0="DAV:">${xml}</ns0:multistatus>`;
      return send(res, 207, document, { "Content-Type": "application/xml; charset=utf-8" });
    }

    if (method === "GET") {
      const node = nodes.get(target);
      if (!node) return send(res, 404);
      if (node.kind === "dir") return send(res, 405);
      return send(res, 200, node.data, { "Content-Type": "application/octet-stream" });
    }

    if (method === "PUT") {
      const parent = nodes.get(parentOf(target) ?? "/");
      if (!parent || parent.kind !== "dir") return send(res, 409);
      const existing = nodes.get(target);
      if (existing?.kind === "dir") return send(res, 405);
      nodes.set(target, { kind: "file", data: body, modified: new Date() });
      return send(res, existing ? 204 : 201);
    }

    if (method === "MKCOL") {
      if (nodes.has(target)) return send(res, 405);
      const parent = nodes.get(parentOf(target) ?? "/");
      if (!parent || parent.kind !== "dir") return send(res, 409);
      nodes.set(target, { kind: "dir", data: Buffer.alloc(0), modified: new Date() });
      return send(res, 201);
    }

    if (method === "DELETE") {
      if (!nodes.has(target) || target === "/") return send(res, 404);
      for (const path of [...nodes.keys()]) {
        if (path === target || path.startsWith(`${target}/`)) {
          nodes.delete(path);
        }
      }
      return send(res, 204);
    }

    if (method === "MOVE") {
      const destinationHeader = String(req.headers.destination ?? "");
      const destinationPath = normalize(decodeURIComponent(new URL(destinationHeader).pathname).slice(prefix.length));
      if (!nodes.has(target)) return send(res, 404);
      const destinationParent = nodes.get(parentOf(destinationPath) ?? "/");
      if (!destinationParent || destinationParent.kind !== "dir") return send(res, 409);
      const overwritten = nodes.has(destinationPath);
      if (overwritten) {
        for (const path of [...nodes.keys()]) {
          if (path === destinationPath || path.startsWith(`${destinationPath}/`)) nodes.delete(path);
        }
      }
      for (const [path, node] of [...nodes.entries()]) {
        if (path === target || path.startsWith(`${target}/`)) {
          nodes.delete(path);
          nodes.set(destinationPath + path.slice(target.length), node);
        }
      }
      return send(res, overwritten ? 204 : 201);
    }

    return send(res, 405);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}${prefix}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      })
  };
};
