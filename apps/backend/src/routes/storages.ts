import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { StorageConfig, StorageDetails } from "@mfm/shared";
import type { AppContext } from "../app-context.js";
import { toDriverError } from "../drivers/driver-error.js";
import { DRIVER_METADATA } from "../services/driver-metadata.js";

export const createStorageSchema = z.object({
  name: z.string().min(1),
  provider: z.enum(["local", "agent", "s3", "webdav", "sftp", "ftp", "smb", "filen", "koofr", "gdrive", "onedrive"]),
  accentColor: z.union([
    z.enum(["sky", "emerald", "amber", "violet", "rose", "cyan", "teal", "indigo"]),
    z.string().regex(/^#[0-9a-fA-F]{6}$/)
  ]),
  mountPath: z.string().default("/"),
  order: z.number().int().nonnegative().optional(),
  remark: z.string().optional(),
  disabled: z.boolean().optional(),
  rootPath: z.string().default("/"),
  options: z.record(z.string(), z.unknown()).optional()
});

const patchStorageSchema = createStorageSchema.partial();
const reorderStoragesSchema = z.object({
  ids: z.array(z.string().min(1)).min(1)
});
const testStorageSchema = createStorageSchema.partial().extend({
  provider: z.enum(["local", "agent", "s3", "webdav", "sftp", "ftp", "smb", "filen", "koofr", "gdrive", "onedrive"])
});

const asText = (value: unknown): string => String(value ?? "").trim();

const CONFIG_MANAGED_MESSAGE = "Storage is defined in the storages config file; edit that file instead";

const asPort = (value: unknown): number | null => {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    return Number.NaN;
  }
  return parsed;
};

export const validateStoragePayload = (payload: z.infer<typeof createStorageSchema>): string | null => {
  const getOpt = (key: string) => asText(payload.options?.[key]);

  switch (payload.provider) {
    case "local": {
      const rootPath = getOpt("rootPath") || asText(payload.rootPath) || asText(payload.mountPath);
      if (!rootPath) return "Local requires rootPath";
      return null;
    }
    case "s3": {
      const endpoint = getOpt("endpoint");
      const bucket = getOpt("bucket");
      const accessKeyId = getOpt("accessKeyId");
      const secretAccessKey = getOpt("secretAccessKey");
      if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
        return "S3 requires endpoint, bucket, accessKeyId and secretAccessKey";
      }
      try {
        new URL(endpoint);
      } catch {
        return "S3 endpoint must be a valid URL";
      }
      return null;
    }
    case "webdav": {
      const baseUrl = getOpt("baseUrl");
      const username = getOpt("username");
      const password = getOpt("password");
      if (!baseUrl || !username || !password) {
        return "WebDAV requires baseUrl, username and password";
      }
      try {
        new URL(baseUrl);
      } catch {
        return "WebDAV baseUrl must be a valid URL";
      }
      return null;
    }
    case "sftp": {
      const host = getOpt("host");
      const username = getOpt("username");
      const password = getOpt("password");
      const privateKey = getOpt("privateKey");
      const rootPath = getOpt("rootPath") || asText(payload.mountPath);
      const port = asPort(payload.options?.port);
      if (!host || !username) {
        return "SFTP requires host and username";
      }
      if (!password && !privateKey) {
        return "SFTP requires password or privateKey";
      }
      if (Number.isNaN(port)) {
        return "SFTP port must be an integer between 1 and 65535";
      }
      if (!rootPath) {
        return "SFTP requires rootPath";
      }
      return null;
    }
    case "ftp": {
      const host = getOpt("host");
      const username = getOpt("username");
      const password = getOpt("password");
      const rootPath = getOpt("rootPath") || asText(payload.mountPath);
      const port = asPort(payload.options?.port);
      if (!host || !username || !password) {
        return "FTP requires host, username and password";
      }
      if (Number.isNaN(port)) {
        return "FTP port must be an integer between 1 and 65535";
      }
      if (!rootPath) {
        return "FTP requires rootPath";
      }
      return null;
    }
    case "smb": {
      const host = getOpt("host");
      const share = getOpt("share");
      const username = getOpt("username");
      const password = getOpt("password");
      const rootPath = getOpt("rootPath") || asText(payload.mountPath);
      if (!host || !share || !username || !password) {
        return "SMB requires host, share, username and password";
      }
      if (!rootPath) {
        return "SMB requires rootPath";
      }
      return null;
    }
    case "agent": {
      const host = getOpt("host");
      const token = getOpt("token");
      const rootPath = getOpt("rootPath");
      const port = asPort(payload.options?.port);
      if (!host || !token || !rootPath) {
        return "Agent requires host, token and rootPath";
      }
      if (/[/\s]/.test(host)) {
        return "Agent host must be a host name or IP address, without scheme or path";
      }
      if (Number.isNaN(port)) {
        return "Agent port must be an integer between 1 and 65535";
      }
      return null;
    }
    case "filen": {
      const email = getOpt("email");
      const password = getOpt("password");
      const twoFactorCode = getOpt("twoFactorCode");
      if (!email || !password) {
        return "Filen requires email and password";
      }
      if (twoFactorCode && !/^\d{6}$/.test(twoFactorCode)) {
        return "Filen 2FA code must have 6 digits";
      }
      return null;
    }
    case "koofr": {
      const email = getOpt("email");
      const applicationPassword = getOpt("applicationPassword");
      const baseUrl = getOpt("baseUrl");
      if (!email || !applicationPassword) {
        return "Koofr requires email and an application password";
      }
      if (baseUrl) {
        try {
          new URL(baseUrl);
        } catch {
          return "Koofr baseUrl must be a valid URL";
        }
      }
      return null;
    }
    case "gdrive": {
      const clientId = getOpt("clientId");
      const clientSecret = getOpt("clientSecret");
      const refreshToken = getOpt("refreshToken");
      const rootFolderId = getOpt("rootFolderId") || "root";
      if (!clientId || !clientSecret || !refreshToken || !rootFolderId) {
        return "Google Drive requires clientId, clientSecret, refreshToken and rootFolderId";
      }
      return null;
    }
    case "onedrive": {
      const tenantId = getOpt("tenantId");
      const clientId = getOpt("clientId");
      const clientSecret = getOpt("clientSecret");
      const refreshToken = getOpt("refreshToken");
      const driveId = getOpt("driveId");
      const rootPath = getOpt("rootPath") || asText(payload.mountPath);
      if (!tenantId || !clientId || !clientSecret || !refreshToken || !driveId) {
        return "OneDrive requires tenantId, clientId, clientSecret, refreshToken and driveId";
      }
      if (!rootPath) {
        return "OneDrive requires rootPath";
      }
      return null;
    }
    default:
      return null;
  }
};

const buildProbeStorage = (payload: z.infer<typeof testStorageSchema>): StorageConfig => ({
  id: `probe-${payload.provider}`,
  name: payload.name ?? `${payload.provider} probe`,
  provider: payload.provider,
  accentColor: "#38bdf8",
  mountPath: String(payload.mountPath ?? "/"),
  order: 0,
  disabled: false,
  online: false,
  status: "unchecked",
  statusMessage: null,
  lastCheckedAt: null,
  rootPath: String(payload.rootPath ?? "/"),
  usage: { totalBytes: null, usedBytes: null, freeBytes: null, usedPercent: null },
  externalMounts: [],
  pinnedFolders: [],
  options: payload.options ?? {}
});

export const registerStorageRoutes = (app: FastifyInstance, ctx: AppContext): void => {
  app.get("/api/storages/drivers", async () => ({
    ok: true,
    data: DRIVER_METADATA.filter((driver) => driver.implemented)
  }));

  app.get("/api/storages/drivers/validate", async () => {
    const providers = DRIVER_METADATA.map((driver) => ({
      provider: driver.provider,
      displayName: driver.displayName,
      implemented: driver.implemented
    }));

    return {
      ok: true,
      data: {
        allReal: providers.every((provider) => provider.implemented),
        providers
      }
    };
  });

  app.post("/api/storages/test", async (request, reply) => {
    const parsed = testStorageSchema.safeParse(request.body);
    if (!parsed.success || !parsed.data.provider) {
      return reply.status(400).send({ ok: false, error: "provider is required" });
    }

    const payload = parsed.data;
    try {
      const validationError = validateStoragePayload(payload as z.infer<typeof createStorageSchema>);
      if (validationError) {
        return reply.status(400).send({ ok: false, error: validationError });
      }

      if (payload.provider === "local") {
        const path = String(payload.options?.rootPath ?? payload.rootPath ?? "/");
        await (await import("node:fs/promises")).stat(path);
        return { ok: true, data: { success: true, message: "Local path is reachable" } };
      }

      const probe = buildProbeStorage(payload);
      const probeDriver = ctx.drivers.resolve(probe);
      if (probeDriver.init) {
        const { entryCount, mountOptions } = await probeDriver.init(probe);
        return {
          ok: true,
          data: {
            success: true,
            message: `Connected. Root folder contains ${entryCount} entries.`,
            entryCount,
            ...(mountOptions ? { mountOptions } : {})
          }
        };
      }

      return { ok: true, data: { success: true, message: `${payload.provider.toUpperCase()} configuration looks valid` } };
    } catch (error) {
      const mapped = toDriverError(error);
      const status = mapped.code === "INVALID_CONFIG" ? 400 : 502;
      return reply.status(status).send({ ok: false, error: mapped.message, code: mapped.code });
    }
  });

  app.get("/api/storages", async () => {
    await ctx.storageService.refreshMetrics();
    await ctx.persist();
    return { ok: true, data: ctx.storageService.getAll() };
  });

  app.get("/api/storages/:id/diagnostics", async (request, reply) => {
    const storageId = (request.params as { id: string }).id;
    let storage: StorageConfig;
    try {
      storage = ctx.storageService.mustFind(storageId);
    } catch {
      return reply.status(404).send({ ok: false, error: "Storage not found" });
    }
    if (storage.disabled) {
      return reply.status(409).send({ ok: false, error: "Storage is disabled" });
    }

    const driver = ctx.drivers.resolve(storage);
    const startedAt = Date.now();
    let rootEntryCount: number | null = null;
    let connection: { ok: true; durationMs: number } | { ok: false; code: string; message: string; durationMs: number };

    try {
      rootEntryCount = driver.init ? (await driver.init(storage)).entryCount : (await driver.list(storage, "/")).length;
      connection = { ok: true, durationMs: Date.now() - startedAt };
      ctx.storageService.setStatus(storage, "working", null);
    } catch (error) {
      const mapped = toDriverError(error);
      connection = { ok: false, code: mapped.code, message: mapped.message, durationMs: Date.now() - startedAt };
      ctx.storageService.setStatus(storage, "error", mapped.message);
    }

    let details: StorageDetails = { usage: { available: false, reason: "Driver does not report capacity" } };
    if (connection.ok && driver.getDetails) {
      try {
        details = await driver.getDetails(storage);
      } catch (error) {
        details = { usage: { available: false, reason: toDriverError(error).message } };
      }
    }
    await ctx.persist();

    return {
      ok: true,
      data: {
        storageId,
        checkedAt: storage.lastCheckedAt,
        connection,
        rootEntryCount: connection.ok ? rootEntryCount : null,
        lastError: connection.ok ? null : connection.message,
        details
      }
    };
  });

  app.post("/api/storages", async (request, reply) => {
    const parsed = createStorageSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ ok: false, error: parsed.error.message });
    }
    const validationError = validateStoragePayload(parsed.data);
    if (validationError) {
      return reply.status(400).send({ ok: false, error: validationError });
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
      const storageId = (request.params as { id: string }).id;
      const existing = ctx.storageService.mustFind(storageId);
      if (existing.managedBy === "config") {
        return reply.status(409).send({ ok: false, error: CONFIG_MANAGED_MESSAGE });
      }
      const merged = {
        ...existing,
        ...parsed.data,
        provider: parsed.data.provider ?? existing.provider,
        options: {
          ...(existing.options ?? {}),
          ...(parsed.data.options ?? {})
        }
      } as z.infer<typeof createStorageSchema>;
      const validationError = validateStoragePayload(merged);
      if (validationError) {
        return reply.status(400).send({ ok: false, error: validationError });
      }

      const updated = ctx.storageService.updateStorage(storageId, {
        ...parsed.data,
        options: merged.options
      });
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
      const storageId = (request.params as { id: string }).id;
      if (ctx.storageService.mustFind(storageId).managedBy === "config") {
        return reply.status(409).send({ ok: false, error: CONFIG_MANAGED_MESSAGE });
      }
      const removed = ctx.storageService.removeStorage(storageId);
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
