import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import mime from "mime-types";
import type { FileSystemEntry, StorageConfig } from "@mfm/shared";
import type { AppContext } from "../app-context.js";
import { toDriverError } from "../drivers/driver-error.js";
import { isArchivePath, ffmpegAvailable } from "../routes/fs.js";

const SIGNED_LINK_TTL_MS = 60 * 60_000;

const onlyOfficeUrl = (): string => (process.env.ONLYOFFICE_URL ?? "").trim().replace(/\/+$/, "");
const onlyOfficeJwtSecret = (): string => (process.env.ONLYOFFICE_JWT_SECRET ?? "").trim();

const b64url = (value: Buffer | string): string => Buffer.from(value).toString("base64url");

// ONLYOFFICE expects the editor config signed as a compact HS256 JWT when JWT is enabled on the
// Document Server. Signing it here avoids pulling in a JWT library for one use.
const signJwt = (payload: Record<string, unknown>, secret: string): string => {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const signature = createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${signature}`;
};

const documentTypeFor = (extension: string): "word" | "cell" | "slide" | "pdf" | null => {
  if (extension === "pdf") return "pdf";
  if (["doc", "docx", "odt", "rtf", "txt", "mht", "htm", "html", "epub", "fb2"].includes(extension)) return "word";
  if (["xls", "xlsx", "ods", "csv", "tsv"].includes(extension)) return "cell";
  if (["ppt", "pptx", "odp", "ppsx"].includes(extension)) return "slide";
  return null;
};

const signaturePayload = (storageId: string, path: string, expires: string): string =>
  `${storageId}\n${path}\n${expires}`;

export const registerIntegrationRoutes = (app: FastifyInstance, ctx: AppContext): void => {
  app.get("/api/integrations", async () => {
    return {
      ok: true,
      data: {
        onlyoffice: { enabled: onlyOfficeUrl().length > 0 },
        transcode: { enabled: await ffmpegAvailable() }
      }
    };
  });

  // The Document Server fetches the file itself and cannot send the app's session cookie, so file
  // access for it goes through a short-lived HMAC-signed URL. The signature is checked here; the
  // global session hook in server.ts skips this route.
  app.get("/api/fs/signed-content", async (request, reply) => {
    const query = request.query as { storageId?: string; path?: string; expires?: string; sig?: string };
    if (!query.storageId || !query.path || !query.expires || !query.sig) {
      return reply.status(400).send({ ok: false, error: "storageId, path, expires and sig are required" });
    }
    const expires = Number(query.expires);
    if (!Number.isFinite(expires) || expires < Date.now()) {
      return reply.status(403).send({ ok: false, error: "Signed link has expired; reopen the document" });
    }
    const expected = createHmac("sha256", ctx.authService.getSecret())
      .update(signaturePayload(query.storageId, query.path, query.expires))
      .digest();
    let provided: Buffer;
    try {
      provided = Buffer.from(query.sig, "base64url");
    } catch {
      return reply.status(403).send({ ok: false, error: "Invalid signature" });
    }
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return reply.status(403).send({ ok: false, error: "Invalid signature" });
    }

    const storage: StorageConfig = ctx.storageService.mustFind(query.storageId);
    const driver = ctx.drivers.resolve(storage);
    try {
      const data = await driver.download(storage, query.path);
      const name = query.path.split("/").pop() ?? query.path;
      const contentType = mime.contentType(name) || "application/octet-stream";
      const asciiName = query.path.replace(/[^A-Za-z0-9._-]/g, "_").replace(/"/g, "");
      return reply
        .header("Content-Type", contentType)
        .header("Content-Length", data.length)
        .header("Content-Disposition", `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(query.path)}`)
        .send(data);
    } catch (error) {
      const mapped = toDriverError(error);
      return reply.status(502).send({ ok: false, error: mapped.message, code: mapped.code });
    }
  });

  app.post("/api/fs/onlyoffice-config", async (request, reply) => {
    const baseUrl = onlyOfficeUrl();
    if (!baseUrl) {
      return reply.status(409).send({ ok: false, error: "OnlyOffice is not configured; set ONLYOFFICE_URL" });
    }
    const body = request.body as { storageId?: string; path?: string };
    if (!body.storageId || !body.path) {
      return reply.status(400).send({ ok: false, error: "storageId and path are required" });
    }
    if (isArchivePath(body.path)) {
      return reply.status(400).send({ ok: false, error: "Archives cannot be opened as documents" });
    }

    const storage = ctx.storageService.mustFind(body.storageId);
    const driver = ctx.drivers.resolve(storage);
    const name = body.path.split("/").pop() ?? body.path;
    const extension = (name.includes(".") ? name.split(".").pop()! : "").toLowerCase();
    const documentType = documentTypeFor(extension);
    if (!documentType) {
      return reply.status(400).send({ ok: false, error: `OnlyOffice cannot open .${extension} files` });
    }

    // The key tells the Document Server when a file changed: same key reuses its cached copy.
    const parent = body.path.slice(0, body.path.lastIndexOf("/")) || "/";
    const entry: FileSystemEntry | undefined = (await driver.list(storage, parent)).find(
      (item) => item.path === body.path
    );
    const key = createHmac("sha1", "onlyoffice-key")
      .update(`${body.storageId}\n${body.path}\n${entry?.modifiedAt ?? ""}\n${entry?.sizeBytes ?? ""}`)
      .digest("hex")
      .slice(0, 20);

    // The Document Server must reach the backend over the network: prefer PUBLIC_URL, fall back to
    // the Host header of this request (headers.host keeps the port, request.hostname does not).
    const hostHeader = request.headers.host;
    const publicBase = (process.env.PUBLIC_URL ?? "").trim().replace(/\/+$/, "") ||
      (hostHeader ? `${request.protocol}://${hostHeader}` : `${request.protocol}://${request.hostname}`);
    const expires = String(Date.now() + SIGNED_LINK_TTL_MS);
    const signature = createHmac("sha256", ctx.authService.getSecret())
      .update(signaturePayload(body.storageId, body.path, expires))
      .digest("base64url");
    const signedUrl = `${publicBase}/api/fs/signed-content?storageId=${encodeURIComponent(body.storageId)}&path=${encodeURIComponent(body.path)}&expires=${expires}&sig=${signature}`;

    const config: Record<string, unknown> = {
      documentType,
      type: "desktop",
      document: {
        fileType: extension,
        key,
        title: name,
        url: signedUrl,
        permissions: { download: true, print: true }
      },
      editorConfig: {
        mode: "view"
      }
    };
    const jwtSecret = onlyOfficeJwtSecret();
    if (jwtSecret) {
      config.token = signJwt(config, jwtSecret);
    }

    return { ok: true, data: { apiOrigin: baseUrl, config } };
  });
};
