import type { FastifyInstance } from "fastify";
import type { SearchResult } from "@mfm/shared";
import type { AppContext } from "../app-context.js";

export const registerSearchRoutes = (app: FastifyInstance, ctx: AppContext): void => {
  app.get("/api/search", async (request, reply) => {
    const query = String((request.query as Record<string, string>).q ?? "").trim();
    const storageId = (request.query as Record<string, string>).storageId;
    const typeParam = (request.query as Record<string, string>).type ?? "all";
    const type = typeParam === "files" || typeParam === "folders" ? typeParam : "all";

    if (!query) {
      return reply.send({ ok: true, data: [] });
    }

    const storages = storageId
      ? ctx.storageService.getAll().filter((s) => s.id === storageId)
      : ctx.storageService.getAll();

    const resultSets = await Promise.all(
      storages.map(async (storage) => {
        const driver = ctx.drivers.resolve(storage);
        const entries = await driver.search(storage, { query, type, limit: 30 });
        return entries.map(
          (entry): SearchResult => ({
            storageId: storage.id,
            storageName: storage.name,
            accentColor: storage.accentColor,
            entry
          })
        );
      })
    );

    return { ok: true, data: resultSets.flat().slice(0, 120) };
  });
};
