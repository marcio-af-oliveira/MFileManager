import type { DriverMetadata, FileSystemEntry, SearchResult, StorageConfig, TaskItem } from "@mfm/shared";

export const apiGet = async <T>(url: string, signal?: AbortSignal): Promise<T> => {
  const response = await fetch(url, { signal, credentials: "include" });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  const body = await response.json();
  return body.data as T;
};

export const apiSend = async <T>(url: string, method: string, body?: unknown): Promise<T> => {
  const response = await fetch(url, {
    method,
    credentials: "include",
    headers: {
      "Content-Type": "application/json"
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }
  const payload = await response.json();
  return payload.data as T;
};

export const listEntries = (storageId: string, path: string): Promise<FileSystemEntry[]> =>
  apiGet(`/api/fs/list?storageId=${encodeURIComponent(storageId)}&path=${encodeURIComponent(path)}`);

export const requestFolderSize = (storageId: string, path: string): Promise<{ sizeBytes: number | null; cached: boolean; taskId?: string }> =>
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
  type: "all" | "files" | "folders",
  signal?: AbortSignal
): Promise<SearchResult[]> => {
  const scope = storageId === "all" ? "" : `&storageId=${encodeURIComponent(storageId)}`;
  return apiGet(`/api/search?q=${encodeURIComponent(q)}${scope}&type=${type}`, signal);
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
