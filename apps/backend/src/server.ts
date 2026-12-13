import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { AppContext } from "./app-context.js";
import { registerStorageRoutes } from "./routes/storages.js";
import { registerTaskRoutes } from "./routes/tasks.js";
import { registerFsRoutes } from "./routes/fs.js";
import { registerSearchRoutes } from "./routes/search.js";

const port = Number(process.env.PORT ?? 3400);
const host = process.env.HOST ?? "0.0.0.0";
const dataDir = process.env.DATA_DIR ?? "/app/data";
const serverFilePath = fileURLToPath(import.meta.url);
const serverDir = dirname(serverFilePath);
const frontendDir = process.env.FRONTEND_DIST ?? join(serverDir, "../../frontend/dist");

const start = async (): Promise<void> => {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });
  await app.register(multipart);
  const hasFrontendDist = existsSync(frontendDir);
  if (hasFrontendDist) {
    await app.register(fastifyStatic, {
      root: frontendDir,
      prefix: "/"
    });
  }

  const ctx = new AppContext(join(dataDir, "state.json"));
  await ctx.init();

  app.get("/health", async () => ({ ok: true }));

  registerStorageRoutes(app, ctx);
  registerTaskRoutes(app, ctx);
  registerFsRoutes(app, ctx);
  registerSearchRoutes(app, ctx);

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
