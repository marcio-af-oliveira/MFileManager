import type { FastifyInstance } from "fastify";
import type { SearchResult } from "@mfm/shared";
import type { AppContext } from "../app-context.js";

// Remote storages (agent, WebDAV, S3, ...) may walk huge trees over the network. Search must
// stay interactive, so each storage only gets this long before its (partial) results are skipped.
const PER_STORAGE_TIMEOUT_MS = 15_000;

const withTimeout = async <T>(work: Promise<T>, fallback: T): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), PER_STORAGE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

export const registerSearchRoutes = (app: FastifyInstance, ctx: AppContext): void => {
  app.get("/api/search", async (request, reply) => {
    const query = String((request.query as Record<string, string>).q ?? "").trim();
    const storageId = (request.query as Record<string, string>).storageId;
    const typeParam = (request.query as Record<string, string>).type ?? "all";
    const type = typeParam === "files" || typeParam === "folders" ? typeParam : "all";
    // Comma-separated extensions ("pdf, docx"); a leading dot is optional. Empty means no filter.
    const extensions = String((request.query as Record<string, string>).ext ?? "")
      .split(",")
      .map((ext) => ext.trim().replace(/^\./, "").toLowerCase())
      .filter(Boolean);

    if (!query) {
      return reply.send({ ok: true, data: [] });
    }

    const storages = storageId
      ? ctx.storageService.getAll().filter((s) => s.id === storageId)
      : ctx.storageService.getAll();

    // One unreachable, unreadable, or slow storage must not blank or block the results of the others.
    const resultSets = await Promise.all(
      storages.map(async (storage) => {
        try {
          const driver = ctx.drivers.resolve(storage);
          const entries = await withTimeout(
            driver.search(storage, { query, type, limit: 30 }),
            []
          );
          const filtered = entries.filter((entry) => {
            if (extensions.length === 0) {
              return true;
            }
            const dot = entry.name.lastIndexOf(".");
            if (dot <= 0 || dot === entry.name.length - 1) {
              return false;
            }
            return extensions.includes(entry.name.slice(dot + 1).toLowerCase());
          });
          return filtered.map(
            (entry): SearchResult => ({
              storageId: storage.id,
              storageName: storage.name,
              accentColor: storage.accentColor,
              entry
            })
          );
        } catch {
          return [];
        }
      })
    );

    return { ok: true, data: resultSets.flat().slice(0, 120) };
  });
};
