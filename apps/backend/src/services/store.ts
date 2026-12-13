import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { PersistedState } from "../types.js";

const defaultState = (): PersistedState => ({
  storages: [
    {
      id: "local-main",
      name: "Local Main",
      provider: "local",
      accentColor: "sky",
      online: true,
      rootPath: "/",
      usage: { totalBytes: null, usedBytes: null, freeBytes: null, usedPercent: null },
      externalMounts: [],
      pinnedFolders: [],
      options: { rootPath: "/", mountRoots: ["/mnt", "/media", "/volumes"] }
    }
  ],
  tasks: [],
  folderSizeCache: {}
});

export class JsonStore {
  constructor(private readonly filePath: string) {}

  async load(): Promise<PersistedState> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as PersistedState;
      return {
        ...defaultState(),
        ...parsed,
        storages: parsed.storages ?? defaultState().storages,
        tasks: parsed.tasks ?? [],
        folderSizeCache: parsed.folderSizeCache ?? {}
      };
    } catch {
      const state = defaultState();
      await this.save(state);
      return state;
    }
  }

  async save(state: PersistedState): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(state, null, 2), "utf8");
  }
}
