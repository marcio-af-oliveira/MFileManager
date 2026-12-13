import type { DriverMetadata, FileSystemEntry, SearchResult, StorageConfig, TaskItem } from "@mfm/shared";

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

export const requestFolderSize = (storageId: string, path: string): Promise<{ sizeBytes: number | null; cached: boolean; taskId?: string; unavailable?: boolean }> =>
  apiGet(`/api/fs/folder-size?storageId=${encodeURIComponent(storageId)}&path=${encodeURIComponent(path)}`);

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

export const listStorages = (): Promise<StorageConfig[]> => apiGet("/api/storages");

export const searchEntries = (
  q: string,
  storageId: string,
  signal?: AbortSignal
): Promise<SearchResult[]> => {
  const scope = storageId === "all" ? "" : `&storageId=${encodeURIComponent(storageId)}`;
  return apiGet(`/api/search?q=${encodeURIComponent(q)}${scope}`, signal);
};

export const fetchTasks = (): Promise<TaskItem[]> => apiGet("/api/tasks");

export const listStorageDrivers = (): Promise<DriverMetadata[]> => apiGet("/api/storages/drivers");

export const testStorageConfig = (payload: Record<string, unknown>): Promise<{ success: boolean; message: string }> =>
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

export const authMe = (): Promise<{ username: string; theme: { mode: "light" | "dark" | "system" } }> =>
  apiGet("/api/auth/me");

export const saveThemeMode = (mode: "light" | "dark" | "system"): Promise<{ mode: "light" | "dark" | "system" }> =>
  apiSend("/api/settings/theme", "PATCH", { mode });
