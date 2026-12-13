import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { StorageConfig } from "@mfm/shared";
import { createStorageSchema, validateStoragePayload } from "../routes/storages.js";
import type { StorageService } from "./storage-service.js";

const entrySchema = createStorageSchema
  .extend({
    id: z.string().regex(/^[A-Za-z0-9_-]+$/, "id may only contain letters, digits, '-' and '_'"),
    accentColor: createStorageSchema.shape.accentColor.optional()
  })
  .strict();

const fileSchema = z.object({ storages: z.array(entrySchema) }).strict();

export type StorageConfigEntry = z.infer<typeof entrySchema>;

const ENV_REFERENCE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

const resolveEnvReferences = (
  storageId: string,
  options: Record<string, unknown> | undefined
): Record<string, unknown> | undefined => {
  if (!options) {
    return options;
  }
  return Object.fromEntries(
    Object.entries(options).map(([key, value]) => {
      const match = typeof value === "string" ? ENV_REFERENCE.exec(value) : null;
      if (!match) {
        return [key, value];
      }
      const resolved = process.env[match[1]];
      if (resolved === undefined) {
        throw new Error(`Storage "${storageId}": option "${key}" needs environment variable ${match[1]}, which is not set`);
      }
      return [key, resolved];
    })
  );
};

export const parseStorageConfigFile = (raw: string): StorageConfigEntry[] => {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Storages config file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }

  const parsed = fileSchema.safeParse(json);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`);
    throw new Error(`Invalid storages config file: ${details.join("; ")}`);
  }

  const seenIds = new Set<string>();
  return parsed.data.storages.map((entry) => {
    if (seenIds.has(entry.id)) {
      throw new Error(`Duplicate storage id "${entry.id}" in storages config file`);
    }
    seenIds.add(entry.id);

    const resolved = { ...entry, options: resolveEnvReferences(entry.id, entry.options) };
    const validationError = validateStoragePayload({
      ...resolved,
      accentColor: resolved.accentColor ?? "#38bdf8"
    });
    if (validationError) {
      throw new Error(`Storage "${entry.id}": ${validationError}`);
    }
    return resolved;
  });
};

const definedFields = (value: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined));

// The config file is authoritative for the storages it lists: entries are created or updated by id,
// and previously config-managed storages that were removed from the file are deleted.
export const applyStorageConfigFile = async (filePath: string, storages: StorageService): Promise<void> => {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return;
    }
    throw error;
  }

  const entries = parseStorageConfigFile(raw);
  const desiredIds = new Set(entries.map((entry) => entry.id));

  for (const existing of [...storages.getAll()]) {
    if (existing.managedBy === "config" && !desiredIds.has(existing.id)) {
      storages.removeStorage(existing.id);
    }
  }

  for (const entry of entries) {
    const patch = {
      ...definedFields(entry),
      remark: entry.remark,
      disabled: entry.disabled ?? false,
      managedBy: "config"
    } as Partial<StorageConfig>;

    const exists = storages.getAll().some((storage) => storage.id === entry.id);
    if (exists) {
      storages.updateStorage(entry.id, patch);
    } else {
      storages.createStorage(patch);
    }
  }
};
