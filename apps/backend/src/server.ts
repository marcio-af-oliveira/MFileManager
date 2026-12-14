import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { AppContext } from "./app-context.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerStorageRoutes } from "./routes/storages.js";
import { registerTaskRoutes } from "./routes/tasks.js";
import { registerFsRoutes } from "./routes/fs.js";
import { registerSearchRoutes } from "./routes/search.js";
import { registerIntegrationRoutes } from "./routes/integrations.js";

const port = Number(process.env.PORT ?? 3400);
const host = process.env.HOST ?? "0.0.0.0";
const dataDir = process.env.DATA_DIR ?? "/app/data";
const dbFilePath = join(dataDir, "app.db");
const serverFilePath = fileURLToPath(import.meta.url);
const serverDir = dirname(serverFilePath);
const frontendDir = process.env.FRONTEND_DIST ?? join(serverDir, "../../frontend/dist");

const start = async (): Promise<void> => {
  const app = Fastify({ logger: true });
  await app.register(cors, {
    origin: true,
    credentials: true
  });
  await app.register(cookie);
  await app.register(multipart);
  const hasFrontendDist = existsSync(frontendDir);
  if (hasFrontendDist) {
    await app.register(fastifyStatic, {
      root: frontendDir,
      prefix: "/"
    });
  }

  const storagesConfigPath = process.env.STORAGES_CONFIG_FILE ?? join(dataDir, "storages.json");
  const ctx = new AppContext(join(dataDir, "state.json"), dbFilePath, dataDir, storagesConfigPath);
  await ctx.init();

  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/api")) {
      return;
    }
    if (request.url === "/api/auth/login") {
      return;
    }
    // The OnlyOffice Document Server fetches files with a signed URL and cannot carry the session cookie.
    if (request.url.startsWith("/api/fs/signed-content?") || request.url === "/api/fs/signed-content") {
      return;
    }
    const session = ctx.authService.validateSession(request.cookies.mfm_session);
    if (!session) {
      return reply.status(401).send({ ok: false, error: "Unauthorized" });
    }
  });

  app.get("/health", async () => ({ ok: true }));

  registerAuthRoutes(app, ctx);
  registerStorageRoutes(app, ctx);
  registerTaskRoutes(app, ctx);
  registerFsRoutes(app, ctx);
  registerSearchRoutes(app, ctx);
  registerIntegrationRoutes(app, ctx);

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith("/api")) {
      reply.status(404).send({ ok: false, error: "Not found" });
      return;
    }
    if (!hasFrontendDist) {
      reply.status(404).send({ ok: false, error: "Frontend bundle not found" });
      return;
    }
    void reply.sendFile("index.html");
  });

  await app.listen({ port, host });
};

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
