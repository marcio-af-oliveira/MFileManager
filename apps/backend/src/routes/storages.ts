import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../app-context.js";
import { DRIVER_METADATA } from "../services/driver-metadata.js";

const createStorageSchema = z.object({
  name: z.string().min(1),
  provider: z.enum(["local", "s3", "webdav", "sftp", "ftp", "smb", "filen", "gdrive", "onedrive"]),
  accentColor: z.union([
    z.enum(["sky", "emerald", "amber", "violet", "rose", "cyan", "teal", "indigo"]),
    z.string().regex(/^#[0-9a-fA-F]{6}$/)
  ]),
  mountPath: z.string().default("/"),
  order: z.number().int().nonnegative().optional(),
  remark: z.string().optional(),
  disabled: z.boolean().optional(),
  rootPath: z.string().default("/"),
  options: z.record(z.unknown()).optional()
});

const patchStorageSchema = createStorageSchema.partial();
const reorderStoragesSchema = z.object({
  ids: z.array(z.string().min(1)).min(1)
});
const testStorageSchema = createStorageSchema.partial().extend({
  provider: z.enum(["local", "s3", "webdav", "sftp", "ftp", "smb", "filen", "gdrive", "onedrive"])
});

export const registerStorageRoutes = (app: FastifyInstance, ctx: AppContext): void => {
  app.get("/api/storages/drivers", async () => ({ ok: true, data: DRIVER_METADATA }));

  app.post("/api/storages/test", async (request, reply) => {
    const parsed = testStorageSchema.safeParse(request.body);
    if (!parsed.success || !parsed.data.provider) {
      return reply.status(400).send({ ok: false, error: "provider is required" });
    }

    const payload = parsed.data;
    try {
      if (payload.provider === "local") {
        const path = String(payload.options?.rootPath ?? payload.rootPath ?? "/");
        await (await import("node:fs/promises")).stat(path);
        return { ok: true, data: { success: true, message: "Local path is reachable" } };
      }

      if (payload.provider === "s3") {
        const endpoint = String(payload.options?.endpoint ?? "");
        const bucket = String(payload.options?.bucket ?? "");
        const accessKeyId = String(payload.options?.accessKeyId ?? "");
        const secretAccessKey = String(payload.options?.secretAccessKey ?? "");
        if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
          return reply.status(400).send({ ok: false, error: "S3 requires endpoint, bucket, accessKeyId and secretAccessKey" });
        }
        new URL(endpoint);
        return { ok: true, data: { success: true, message: "S3 configuration looks valid" } };
      }

      if (payload.provider === "webdav") {
        const baseUrl = String(payload.options?.baseUrl ?? "");
        const username = String(payload.options?.username ?? "");
        const password = String(payload.options?.password ?? "");
        if (!baseUrl || !username || !password) {
          return reply.status(400).send({ ok: false, error: "WebDAV requires baseUrl, username and password" });
        }
        const token = Buffer.from(`${username}:${password}`).toString("base64");
        const response = await fetch(baseUrl, {
          method: "OPTIONS",
          headers: {
            Authorization: `Basic ${token}`
          }
        });
        if (!response.ok) {
          return reply.status(400).send({ ok: false, error: `WebDAV test failed with status ${response.status}` });
        }
        return { ok: true, data: { success: true, message: "WebDAV endpoint reachable" } };
      }

      if (payload.provider === "filen") {
        const email = String(payload.options?.email ?? "").trim();
        const password = String(payload.options?.password ?? "").trim();
        if (!email || !password) {
          return reply.status(400).send({ ok: false, error: "Filen requires email and password" });
        }
        const twoFactorCode = String(payload.options?.twoFactorCode ?? "").trim();
        if (twoFactorCode && !/^\d{6}$/.test(twoFactorCode)) {
          return reply.status(400).send({ ok: false, error: "Filen 2FA code must have 6 digits" });
        }
        return { ok: true, data: { success: true, message: "Filen configuration looks valid" } };
      }

      return { ok: true, data: { success: true, message: "Driver scaffold accepted" } };
    } catch (error) {
      return reply.status(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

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

  app.post("/api/storages/reorder", async (request, reply) => {
    const parsed = reorderStoragesSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ ok: false, error: parsed.error.message });
    }
    try {
      const reordered = ctx.storageService.reorderStorages(parsed.data.ids);
      await ctx.persist();
      return { ok: true, data: reordered };
    } catch (error) {
      return reply.status(400).send({ ok: false, error: String(error) });
    }
  });

  app.delete("/api/storages/:id", async (request, reply) => {
    try {
      const removed = ctx.storageService.removeStorage((request.params as { id: string }).id);
      await ctx.persist();
      return { ok: true, data: removed };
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
