import { useCallback, useEffect, useMemo, useState } from "react";
import { nanoid } from "nanoid";
import type { FileSystemEntry, SearchResult, StorageConfig, TabState, TaskItem } from "@mfm/shared";
import { apiSend, fetchTasks, listEntries, listStorages, requestFolderSize, searchEntries } from "./lib/api";
import { useDebouncedValue } from "./hooks/useDebouncedValue";
import { useTasksStream } from "./hooks/useTasksStream";
import { Sidebar } from "./components/layout/Sidebar";
import { TopBar } from "./components/layout/TopBar";
import { TabBar } from "./components/layout/TabBar";
import { ExplorerTable } from "./components/explorer/ExplorerTable";
import { ConfirmPopup } from "./components/ui/ConfirmPopup";
import { BaseModal } from "./components/ui/BaseModal";
import { TasksZone } from "./components/layout/TasksZone";

const createTab = (storageId: string): TabState => ({
  id: nanoid(),
  title: "New Tab",
  pinned: false,
  storageId,
  currentPath: "/",
  selectedPaths: [],
  scrollTop: 0,
  viewMode: "list"
});

export const App = (): JSX.Element => {
  const [storages, setStorages] = useState<StorageConfig[]>([]);
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("");
  const [entries, setEntries] = useState<FileSystemEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState("all");
  const [searchType, setSearchType] = useState<"all" | "files" | "folders">("all");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [tasksOpen, setTasksOpen] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<FileSystemEntry | null>(null);
  const [previewTarget, setPreviewTarget] = useState<FileSystemEntry | null>(null);

  const debouncedSearch = useDebouncedValue(searchQuery, 280);

  const activeTab = useMemo(() => tabs.find((tab) => tab.id === activeTabId) ?? null, [tabs, activeTabId]);

  const activeStorage = useMemo(
    () => storages.find((storage) => storage.id === activeTab?.storageId) ?? null,
    [storages, activeTab?.storageId]
  );

  const refreshStorages = useCallback(async () => {
    const data = await listStorages();
    setStorages(data);
    if (!activeTabId && data.length > 0) {
      const tab = createTab(data[0].id);
      setTabs([tab]);
      setActiveTabId(tab.id);
    }
  }, [activeTabId]);

  const loadEntries = useCallback(async () => {
    if (!activeTab) return;
    setLoadingEntries(true);
    try {
      const data = await listEntries(activeTab.storageId, activeTab.currentPath);
      setEntries(data);

      const foldersToResolve = data.filter((entry) => entry.type === "folder" && entry.sizeBytes === null);
      for (const folder of foldersToResolve) {
        void requestFolderSize(folder.storageId, folder.path);
      }
    } finally {
      setLoadingEntries(false);
    }
  }, [activeTab]);

  useEffect(() => {
    void refreshStorages();
    void fetchTasks().then(setTasks);
  }, [refreshStorages]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "t") {
        event.preventDefault();
        if (!storages[0]) return;
        const tab = createTab(storages[0].id);
        setTabs((current) => [...current, tab]);
        setActiveTabId(tab.id);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [storages]);

  useEffect(() => {
    if (!debouncedSearch.trim()) {
      setSearchResults([]);
      return;
    }

    const controller = new AbortController();
    void searchEntries(debouncedSearch, searchScope, searchType, controller.signal).then(setSearchResults).catch(() => {
      setSearchResults([]);
    });

    return () => controller.abort();
  }, [debouncedSearch, searchScope, searchType]);

  useTasksStream({
    onSnapshot: setTasks,
    onUpdate: (task) => {
      setTasks((current) => {
        const index = current.findIndex((item) => item.id === task.id);
        if (index === -1) return [task, ...current];
        const cloned = [...current];
        cloned[index] = task;
        return cloned;
      });
    }
  });

  const navigate = (storageId: string, path: string): void => {
    if (!activeTab) return;
    setTabs((current) => current.map((tab) => (tab.id === activeTab.id ? { ...tab, storageId, currentPath: path } : tab)));
  };

  const onOpenEntry = (entry: FileSystemEntry): void => {
    if (entry.type === "folder") {
      navigate(entry.storageId, entry.path);
      return;
    }
    setPreviewTarget(entry);
  };

  const onCreateTab = (): void => {
    if (!storages[0]) return;
    const tab = createTab(storages[0].id);
    setTabs((current) => [...current, tab]);
    setActiveTabId(tab.id);
  };

  const nonCompletedTasks = tasks.filter((task) => task.status === "running" || task.status === "queued");

  return (
    <div className="flex h-screen w-full flex-col text-ink">
      <TabBar
        tabs={tabs}
        activeTabId={activeTabId}
        storages={storages}
        onActivate={setActiveTabId}
        onCreate={onCreateTab}
        onClose={(tabId) => {
          setTabs((current) => current.filter((tab) => tab.id !== tabId));
          if (activeTabId === tabId && tabs.length > 1) {
            setActiveTabId(tabs.find((tab) => tab.id !== tabId)!.id);
          }
        }}
        onDuplicate={(tabId) => {
          const source = tabs.find((tab) => tab.id === tabId);
          if (!source) return;
          const duplicate = { ...source, id: nanoid(), title: `${source.title} (copy)` };
          setTabs((current) => [...current, duplicate]);
          setActiveTabId(duplicate.id);
        }}
        onTogglePin={(tabId) =>
          setTabs((current) => current.map((tab) => (tab.id === tabId ? { ...tab, pinned: !tab.pinned } : tab)))
        }
      />

      <TopBar
        query={searchQuery}
        setQuery={setSearchQuery}
        searchScope={searchScope}
        setSearchScope={setSearchScope}
        searchType={searchType}
        setSearchType={setSearchType}
        storages={storages}
        results={searchResults}
        tasksCount={nonCompletedTasks.length}
        onToggleTasks={() => setTasksOpen((value) => !value)}
        onResultClick={(result) => {
          navigate(result.storageId, result.entry.type === "folder" ? result.entry.path : result.entry.path.split("/").slice(0, -1).join("/") || "/");
          setSearchQuery("");
        }}
      />

      <div className="flex min-h-0 flex-1">
        <Sidebar storages={storages} activeStorageId={activeStorage?.id ?? ""} onNavigate={navigate} />

        <main className="flex min-w-0 flex-1 flex-col p-3">
          <div className="mb-3 flex items-center justify-between rounded-xl bg-[#f7ecdd] p-2 text-sm">
            <div>
              <strong>{activeStorage?.name ?? "No storage"}</strong>
              <span className="ml-2 text-muted">{activeTab?.currentPath}</span>
            </div>
            <div className="flex gap-2">
              <button
                className="rounded border px-2 py-1"
                onClick={async () => {
                  if (!activeTab) return;
                  const folderName = window.prompt("Folder name");
                  if (!folderName) return;
                  const target = `${activeTab.currentPath.replace(/\/$/, "")}/${folderName}`;
                  await apiSend("/api/fs/mkdir", "POST", { storageId: activeTab.storageId, path: target });
                  await loadEntries();
                }}
              >
                New Folder
              </button>
              <button
                className="rounded border px-2 py-1"
                onClick={async () => {
                  if (!activeTab) return;
                  const label = window.prompt("Pin label", activeTab.currentPath);
                  await apiSend(`/api/storages/${activeTab.storageId}/pins`, "POST", {
                    path: activeTab.currentPath,
                    label: label || activeTab.currentPath
                  });
                  await refreshStorages();
                }}
              >
                Pin Current Folder
              </button>
            </div>
          </div>

          <ExplorerTable
            entries={entries}
            loading={loadingEntries}
            selectedPath={activeTab?.selectedPaths[0] ?? null}
            onOpen={onOpenEntry}
            onSelect={(entry) => {
              if (!activeTab) return;
              setTabs((current) =>
                current.map((tab) => (tab.id === activeTab.id ? { ...tab, selectedPaths: [entry.path] } : tab))
              );
            }}
            onPinFolder={async (entry) => {
              await apiSend(`/api/storages/${entry.storageId}/pins`, "POST", {
                path: entry.path,
                label: entry.name
              });
              await refreshStorages();
            }}
            onDelete={(entry) => setDeleteTarget(entry)}
          />
        </main>
      </div>

      <ConfirmPopup
        open={Boolean(deleteTarget)}
        title="Delete item"
        message={deleteTarget ? `Delete ${deleteTarget.name}? This action cannot be undone.` : ""}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          await apiSend("/api/fs/delete", "POST", { storageId: deleteTarget.storageId, path: deleteTarget.path });
          setDeleteTarget(null);
          await loadEntries();
        }}
      />

      <BaseModal title="File Preview" open={Boolean(previewTarget)} onClose={() => setPreviewTarget(null)}>
        <p className="text-sm">
          Preview for <strong>{previewTarget?.name}</strong>
        </p>
        {previewTarget ? (
          <a
            className="mt-3 inline-block rounded bg-[#2a8f56] px-3 py-2 text-white"
            href={`/api/fs/download?storageId=${encodeURIComponent(previewTarget.storageId)}&path=${encodeURIComponent(previewTarget.path)}`}
            target="_blank"
            rel="noreferrer"
          >
            Open / Download
          </a>
        ) : null}
      </BaseModal>

      <TasksZone
        open={tasksOpen}
        tasks={tasks}
        onClose={() => setTasksOpen(false)}
        onCancel={async (taskId) => {
          await apiSend(`/api/tasks/${taskId}/cancel`, "POST");
        }}
        onRetry={async (taskId) => {
          await apiSend(`/api/tasks/${taskId}/retry`, "POST");
        }}
        onClearCompleted={async () => {
          await apiSend("/api/tasks/completed", "DELETE");
        }}
      />
    </div>
  );
};
