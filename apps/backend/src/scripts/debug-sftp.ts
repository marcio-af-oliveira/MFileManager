import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { SftpStorageDriver } from "../drivers/sftp-storage-driver.js";

const main = async (): Promise<void> => {
  const candidates = [
    resolve(process.cwd(), ".data/state.json"),
    resolve(process.cwd(), "../.data/state.json"),
    resolve(process.cwd(), "../../.data/state.json")
  ];
  const statePath = candidates.find((candidate) => existsSync(candidate));
  if (!statePath) {
    throw new Error("Unable to locate .data/state.json from current working directory");
  }

  const raw = await readFile(statePath, "utf8");
  const state = JSON.parse(raw) as {
    storages: Array<{
      id: string;
      name: string;
      provider: string;
      accentColor: string;
      mountPath: string;
      order: number;
      disabled: boolean;
      online: boolean;
      rootPath: string;
      usage: { totalBytes: number | null; usedBytes: number | null; freeBytes: number | null; usedPercent: number | null };
      externalMounts: unknown[];
      pinnedFolders: unknown[];
      options?: Record<string, unknown>;
    }>;
  };

  const storage = state.storages.find((item) => item.provider === "sftp");
  if (!storage) {
    console.log("No SFTP storage found in .data/state.json");
    return;
  }

  const driver = new SftpStorageDriver();
  try {
    console.log("Using state file:", statePath);
    console.log("Storage:", {
      id: storage.id,
      name: storage.name,
      mountPath: storage.mountPath,
      rootPath: storage.rootPath,
      optionsRootPath: storage.options?.rootPath
    });
    const rootEntries = await driver.list(storage as never, "/");
    console.log("SFTP root entries:", rootEntries.length);
    console.log(rootEntries.slice(0, 20));
  } catch (error) {
    console.error("SFTP list failed:", error instanceof Error ? error.message : String(error));
  }
};

void main();
