import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../app-context.js";

const createStorageSchema = z.object({
  name: z.string().min(1),
  provider: z.enum(["local", "s3", "gdrive", "onedrive", "webdav", "sftp", "smb"]),
  accentColor: z.enum(["sky", "emerald", "amber", "violet", "rose", "cyan", "teal", "indigo"]),
  rootPath: z.string().default("/"),
  options: z.record(z.unknown()).optional()
});

const patchStorageSchema = createStorageSchema.partial();

export const registerStorageRoutes = (app: FastifyInstance, ctx: AppContext): void => {
  app.get("/api/storages", async () => {
    await ctx.storageService.refreshMetrics();
    await ctx.persist();
    return { ok: true, data: ctx.storageService.getAll() };
  });

  app.post("/api/storages", async (request, reply) => {
    const parsed = createStorageSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ ok: false, error: parsed.error.message });
    }
    const created = ctx.storageService.createStorage(parsed.data);
    await ctx.persist();
    return { ok: true, data: created };
  });

  app.patch("/api/storages/:id", async (request, reply) => {
    const parsed = patchStorageSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ ok: false, error: parsed.error.message });
    }
    try {
      const updated = ctx.storageService.updateStorage((request.params as { id: string }).id, parsed.data);
      await ctx.persist();
      return { ok: true, data: updated };
    } catch (error) {
      return reply.status(404).send({ ok: false, error: String(error) });
    }
  });

  app.post("/api/storages/:id/pins", async (request, reply) => {
    const body = request.body as { path?: string; label?: string };
    if (!body?.path) {
      return reply.status(400).send({ ok: false, error: "path is required" });
    }
    const pin = ctx.storageService.addPin((request.params as { id: string }).id, body.path, body.label);
    await ctx.persist();
    return { ok: true, data: pin };
  });

  app.delete("/api/storages/:id/pins/:pinId", async (request) => {
    const params = request.params as { id: string; pinId: string };
    ctx.storageService.removePin(params.id, params.pinId);
    await ctx.persist();
    return { ok: true, data: true };
  });
};
