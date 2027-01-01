import type {
  DriverFieldOption,
  DriverMetadata,
  FileSystemEntry,
  SearchResult,
  StorageConfig,
  TaskItem
} from "@mfm/shared";

const readErrorMessage = async (response: Response): Promise<string> => {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as { error?: unknown };
    if (typeof parsed.error === "string") {
      return parsed.error;
    }
  } catch {
    // Body is not JSON; fall back to the raw text.
  }
  return text || `Request failed with status ${response.status}`;
};

export const apiGet = async <T>(url: string, signal?: AbortSignal): Promise<T> => {
  const response = await fetch(url, { signal, credentials: "include" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  const body = await response.json();
  return body.data as T;
};

export const apiSend = async <T>(url: string, method: string, body?: unknown): Promise<T> => {
  const headers: Record<string, string> = {};
  let requestBody: string | undefined;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    requestBody = JSON.stringify(body);
  }

  const response = await fetch(url, {
    method,
    credentials: "include",
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body: requestBody
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  const json = await response.json();
  return json.data as T;
};

export const listEntries = (storageId: string, path: string): Promise<FileSystemEntry[]> =>
  apiGet(`/api/fs/list?storageId=${encodeURIComponent(storageId)}&path=${encodeURIComponent(path)}`);

export const requestFolderSize = (
  storageId: string,
  path: string,
  refresh = false
): Promise<{ sizeBytes: number | null; cached: boolean; pending?: boolean; unavailable?: boolean }> =>
  apiGet(
    `/api/fs/folder-size?storageId=${encodeURIComponent(storageId)}&path=${encodeURIComponent(path)}${refresh ? "&refresh=1" : ""}`
  );

export const validateSizes = (
  storageId: string,
  path: string
): Promise<{ totalFiles: number; totalFolders: number; totalEntries: number; aggregateBytes: number }> =>
  apiGet(`/api/fs/validate-sizes?storageId=${encodeURIComponent(storageId)}&path=${encodeURIComponent(path)}`);

export const extractArchive = (
  storageId: string,
  archivePath: string,
  destinationPath: string
): Promise<unknown> =>
  apiSend("/api/fs/extract", "POST", { storageId, archivePath, destinationPath });

export const compressEntries = (
  storageId: string,
  paths: string[],
  name?: string,
  destinationDir?: string
): Promise<unknown> =>
  apiSend("/api/fs/compress", "POST", { storageId, paths, name, destinationDir });

export interface Integrations {
  onlyoffice: { enabled: boolean };
  transcode: { enabled: boolean };
}

export const fetchIntegrations = (): Promise<Integrations> => apiGet("/api/integrations");

export interface OnlyOfficeConfig {
  apiOrigin: string;
  config: Record<string, unknown>;
}

export const fetchOnlyOfficeConfig = (storageId: string, path: string): Promise<OnlyOfficeConfig> =>
  apiSend("/api/fs/onlyoffice-config", "POST", { storageId, path });

// `inline` asks for a browser-viewable response (image, video, or text). Without it the file downloads.
export const fileContentUrl = (storageId: string, path: string, inline: boolean): string =>
  `/api/fs/download?storageId=${encodeURIComponent(storageId)}&path=${encodeURIComponent(path)}${inline ? "&disposition=inline" : ""}`;

// Streams the file through server-side ffmpeg into a browser-playable MP4 (slow, but universal).
export const fileTranscodeUrl = (storageId: string, path: string): string =>
  `/api/fs/transcode?storageId=${encodeURIComponent(storageId)}&path=${encodeURIComponent(path)}`;

export const createFile = (storageId: string, path: string): Promise<boolean> =>
  apiSend("/api/fs/create-file", "POST", { storageId, path });

export const renameEntry = (storageId: string, path: string, newName: string): Promise<{ path: string }> =>
  apiSend("/api/fs/rename", "POST", { storageId, path, newName });

// Duplicates a file as "<name>.bak" next to the original, replacing an existing backup.
export const backupEntry = (storageId: string, path: string): Promise<{ path: string }> =>
  apiSend("/api/fs/backup", "POST", { storageId, path });

export const saveTextFile = async (storageId: string, path: string, text: string): Promise<void> => {  const slash = path.lastIndexOf("/");
  const directory = slash <= 0 ? "/" : path.slice(0, slash);
  const name = path.slice(slash + 1);

  const formData = new FormData();
  formData.append("files", new Blob([text], { type: "text/plain" }), name);

  const response = await fetch(
    `/api/fs/upload?storageId=${encodeURIComponent(storageId)}&path=${encodeURIComponent(directory)}`,
    { method: "POST", body: formData, credentials: "include" }
  );
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  await response.json();
};

export const listStorages = (): Promise<StorageConfig[]> => apiGet("/api/storages");

export const searchEntries = (
  q: string,
  storageId: string,
  signal?: AbortSignal,
  kind: string = "all",
  extensions: string[] = []
): Promise<SearchResult[]> => {
  const scope = storageId === "all" ? "" : `&storageId=${encodeURIComponent(storageId)}`;
  const kindParam = kind === "all" ? "" : `&type=${encodeURIComponent(kind)}`;
  const extParam = extensions.length > 0 ? `&ext=${encodeURIComponent(extensions.join(","))}` : "";
  return apiGet(`/api/search?q=${encodeURIComponent(q)}${scope}${kindParam}${extParam}`, signal);
};

export const fetchTasks = (): Promise<TaskItem[]> => apiGet("/api/tasks");

// Bulk copy/move of several items to one destination folder as a single backend task.
export const bulkTransferEntries = (
  mode: "copy" | "move",
  items: Array<{ sourceStorageId: string; sourcePath: string }>,
  destinationStorageId: string,
  destinationPath: string
): Promise<TaskItem> =>
  apiSend("/api/fs/bulk", "POST", { mode, items, destinationStorageId, destinationPath });

export const deleteTask = (taskId: string): Promise<boolean> =>
  apiSend(`/api/tasks/${encodeURIComponent(taskId)}`, "DELETE");

export const listStorageDrivers = (): Promise<DriverMetadata[]> => apiGet("/api/storages/drivers");

export const testStorageConfig = (
  payload: Record<string, unknown>
): Promise<{ success: boolean; message: string; mountOptions?: DriverFieldOption[] }> =>
  apiSend("/api/storages/test", "POST", payload);

export const createStorage = (payload: Record<string, unknown>): Promise<StorageConfig> =>
  apiSend("/api/storages", "POST", payload);

export const updateStorage = (storageId: string, payload: Record<string, unknown>): Promise<StorageConfig> =>
  apiSend(`/api/storages/${encodeURIComponent(storageId)}`, "PATCH", payload);

export const deleteStorage = (storageId: string): Promise<StorageConfig> =>
  apiSend(`/api/storages/${encodeURIComponent(storageId)}`, "DELETE");

export const reorderStorages = (ids: string[]): Promise<StorageConfig[]> =>
  apiSend("/api/storages/reorder", "POST", { ids });

export const deleteStoragePin = (storageId: string, pinId: string): Promise<boolean> =>
  apiSend(`/api/storages/${encodeURIComponent(storageId)}/pins/${encodeURIComponent(pinId)}`, "DELETE");

export const authLogin = (username: string, password: string): Promise<{ username: string }> =>
  apiSend("/api/auth/login", "POST", { username, password });

export const authLogout = (): Promise<boolean> => apiSend("/api/auth/logout", "POST");

export const authMe = (): Promise<{ username: string }> => apiGet("/api/auth/me");
