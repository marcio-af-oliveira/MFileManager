import type { FileSystemEntry, SearchResult, StorageConfig, TaskItem } from "@mfm/shared";

export const apiGet = async <T>(url: string, signal?: AbortSignal): Promise<T> => {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  const body = await response.json();
  return body.data as T;
};

export const apiSend = async <T>(url: string, method: string, body?: unknown): Promise<T> => {
  const response = await fetch(url, {
    method,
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
