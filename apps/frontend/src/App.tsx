import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import type { DriverMetadata, FileSystemEntry, SearchResult, StorageConfig, TabState, TaskItem, ThemeMode } from "@mfm/shared";
import {
  apiSend,
  authLogin,
  authLogout,
  authMe,
  createStorage,
  deleteStorage,
  deleteStoragePin,
  extractArchive,
  fetchTasks,
  listEntries,
  reorderStorages,
  listStorageDrivers,
  listStorages,
  requestFolderSize,
  saveThemeMode,
  validateSizes,
  testStorageConfig,
  searchEntries,
  updateStorage
} from "./lib/api";
import { useDebouncedValue } from "./hooks/useDebouncedValue";
import { useTasksStream } from "./hooks/useTasksStream";
import { Sidebar } from "./components/layout/Sidebar";
import { TopBar } from "./components/layout/TopBar";
import { TabBar } from "./components/layout/TabBar";
import { ExplorerTable } from "./components/explorer/ExplorerTable";
import { ConfirmDialog } from "./components/ui/ConfirmDialog";
import { BaseModal } from "./components/ui/BaseModal";
import { TasksZone } from "./components/layout/TasksZone";
import { t } from "./lib/i18n";
import { AddStorageWizard } from "./components/ui/AddStorageWizard";
import { EditStorageDialog } from "./components/ui/EditStorageDialog";
import { BulkTransferDialog } from "./components/ui/BulkTransferDialog";
import { PromptDialog } from "./components/ui/PromptDialog";
import { ToastStack } from "./components/ui/ToastStack";

interface ToastItem {
  id: string;
  message: string;
  type: "success" | "error" | "info";
}

interface RenamePinTarget {
  storageId: string;
  path: string;
  label: string;
}

type BulkTransferMode = "copy" | "move";

interface BulkTransferRequest {
  mode: BulkTransferMode;
}

interface ExtractArchiveRequest {
  storageId: string;
  archivePath: string;
  destinationPath: string;
}

interface PersistedWorkspaceState {
  tabs: TabState[];
  activeTabId: string;
}

const WORKSPACE_STATE_KEY = "mfm_workspace_state_v1";

const folderSizeKey = (storageId: string, path: string): string => `${storageId}:${path}`;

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
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<string | null>(null);
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [themeMode, setThemeMode] = useState<ThemeMode>(
    (localStorage.getItem("mfm_theme_mode") as ThemeMode | null) ?? "system"
  );

  const [storages, setStorages] = useState<StorageConfig[]>([]);
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("");
  const [entries, setEntries] = useState<FileSystemEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [entriesError, setEntriesError] = useState<string | null>(null);
  const [unavailableSizes, setUnavailableSizes] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState("all");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [tasksOpen, setTasksOpen] = useState(
    () => localStorage.getItem("mfm_tasks_open") === "true"
  );
  const [deleteTarget, setDeleteTarget] = useState<FileSystemEntry | null>(null);
  const [previewTarget, setPreviewTarget] = useState<FileSystemEntry | null>(null);
  const [drivers, setDrivers] = useState<DriverMetadata[]>([]);
  const [driversLoading, setDriversLoading] = useState(false);
  const [showAddStorageWizard, setShowAddStorageWizard] = useState(false);
  const [editingStorage, setEditingStorage] = useState<StorageConfig | null>(null);
  const [deleteStorageTarget, setDeleteStorageTarget] = useState<StorageConfig | null>(null);
  const [renamePinTarget, setRenamePinTarget] = useState<RenamePinTarget | null>(null);
  const [showCreateFolderPrompt, setShowCreateFolderPrompt] = useState(false);
  const [showPinFolderPrompt, setShowPinFolderPrompt] = useState(false);
  const [bulkDeleteTargets, setBulkDeleteTargets] = useState<FileSystemEntry[]>([]);
  const [bulkTransferRequest, setBulkTransferRequest] = useState<BulkTransferRequest | null>(null);
  const [extractArchiveRequest, setExtractArchiveRequest] = useState<ExtractArchiveRequest | null>(null);
  const [activeActionCount, setActiveActionCount] = useState(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const hasRestoredWorkspace = useRef(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const debouncedSearch = useDebouncedValue(searchQuery, 280);

  const activeTab = useMemo(() => tabs.find((tab) => tab.id === activeTabId) ?? null, [tabs, activeTabId]);

  const activeStorage = useMemo(
    () => storages.find((storage) => storage.id === activeTab?.storageId) ?? null,
    [storages, activeTab?.storageId]
  );

  const selectedPaths = activeTab?.selectedPaths ?? [];
  const selectedEntries = useMemo(() => {
    const selected = new Set(selectedPaths);
    return entries.filter((entry) => selected.has(entry.path));
  }, [entries, selectedPaths]);
  const selectedFolders = useMemo(() => selectedEntries.filter((entry) => entry.type === "folder"), [selectedEntries]);
  const selectedArchive = useMemo(() => {
    if (selectedEntries.length !== 1) {
      return null;
    }
    const entry = selectedEntries[0];
    if (entry.type !== "file") {
      return null;
    }
    return /\.(zip|7z|rar|tar|tgz|tar\.gz|tbz2|tar\.bz2|txz|tar\.xz|gz|bz2|xz)$/i.test(entry.name) ? entry : null;
  }, [selectedEntries]);

  const normalizePath = (path: string): string => {
    const trimmed = path.trim();
    if (!trimmed) return "/";
    if (!trimmed.startsWith("/")) return `/${trimmed}`;
    return trimmed;
  };

  const parentPath = (path: string): string => {
    const normalized = normalizePath(path).replace(/\/+$/, "");
    if (!normalized || normalized === "/") {
      return "/";
    }
    const idx = normalized.lastIndexOf("/");
    return idx <= 0 ? "/" : normalized.slice(0, idx);
  };

  const pathSegments = useMemo(() => {
    const currentPath = normalizePath(activeTab?.currentPath ?? "/");
    if (currentPath === "/") {
      return [{ label: "Root", path: "/" }];
    }

    const names = currentPath.split("/").filter(Boolean);
    const segments = [{ label: "Root", path: "/" }];
    let built = "";
    for (const name of names) {
      built += `/${name}`;
      segments.push({ label: name, path: built });
    }
    return segments;
  }, [activeTab?.currentPath]);

  const refreshStorages = useCallback(async () => {
    const data = await listStorages();
    setStorages(data);
  }, []);

  const applyTheme = useCallback((mode: ThemeMode) => {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const dark = mode === "dark" || (mode === "system" && prefersDark);
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#111827" : "#f7ecdd");
    localStorage.setItem("mfm_theme_mode", mode);
  }, []);

  const applyFolderSize = useCallback((storageId: string, path: string, sizeBytes: number) => {
    setEntries((current) =>
      current.map((entry) =>
        entry.type === "folder" && entry.storageId === storageId && entry.path === path ? { ...entry, sizeBytes } : entry
      )
    );
  }, []);

  const markFolderSizeUnavailable = useCallback((storageId: string, path: string) => {
    setUnavailableSizes((current) => new Set(current).add(folderSizeKey(storageId, path)));
  }, []);

  const activeStorageId = activeTab?.storageId ?? null;
  const activePath = activeTab?.currentPath ?? null;

  const loadEntries = useCallback(async () => {
    if (activeStorageId === null || activePath === null) return;
    setLoadingEntries(true);
    setEntriesError(null);
    try {
      const data = await listEntries(activeStorageId, activePath);
      setEntries(data);

      const foldersToResolve = data.filter((entry) => entry.type === "folder" && entry.sizeBytes === null);
      for (const folder of foldersToResolve) {
        requestFolderSize(folder.storageId, folder.path)
          .then((result) => {
            if (result.sizeBytes !== null) {
              applyFolderSize(folder.storageId, folder.path, result.sizeBytes);
            } else if (result.unavailable) {
              markFolderSizeUnavailable(folder.storageId, folder.path);
            }
          })
          .catch(() => markFolderSizeUnavailable(folder.storageId, folder.path));
      }
    } catch (error) {
      setEntries([]);
      setEntriesError(error instanceof Error ? error.message : "Unable to list files");
    } finally {
      setLoadingEntries(false);
    }
  }, [activeStorageId, activePath, applyFolderSize, markFolderSizeUnavailable]);

  const pushToast = useCallback((message: string, type: ToastItem["type"]) => {
    const id = nanoid();
    setToasts((current) => [...current, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 3500);
  }, []);

  const executeAction = useCallback(
    async <T,>(work: () => Promise<T>, options?: { successMessage?: string; errorMessage?: string; rethrow?: boolean }) => {
      setActiveActionCount((count) => count + 1);
      try {
        const result = await work();
        if (options?.successMessage) {
          pushToast(options.successMessage, "success");
        }
        return result;
      } catch (error) {
        const fallback = options?.errorMessage ?? "Action failed";
        const message = error instanceof Error ? error.message : fallback;
        pushToast(message, "error");
        if (options?.rethrow) {
          throw error;
        }
        return undefined as T;
      } finally {
        setActiveActionCount((count) => Math.max(0, count - 1));
      }
    },
    [pushToast]
  );

  useEffect(() => {
    applyTheme(themeMode);
  }, [themeMode, applyTheme]);

  useEffect(() => {
    localStorage.setItem("mfm_tasks_open", String(tasksOpen));
  }, [tasksOpen]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }
    const payload: PersistedWorkspaceState = {
      tabs,
      activeTabId
    };
    localStorage.setItem(WORKSPACE_STATE_KEY, JSON.stringify(payload));
  }, [tabs, activeTabId, currentUser]);

  useEffect(() => {
    void (async () => {
      try {
        const session = await authMe();
        setCurrentUser(session.username);
        setThemeMode(session.theme.mode);
        applyTheme(session.theme.mode);
      } catch {
        setCurrentUser(null);
      } finally {
        setIsAuthLoading(false);
      }
    })();
  }, [applyTheme]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }
    void refreshStorages();
    void fetchTasks().then(setTasks);
    setDriversLoading(true);
    void listStorageDrivers()
      .then(setDrivers)
      .finally(() => setDriversLoading(false));
  }, [refreshStorages, currentUser]);

  useEffect(() => {
    if (!currentUser || hasRestoredWorkspace.current) {
      return;
    }

    if (storages.length === 0) {
      hasRestoredWorkspace.current = true;
      setTabs([]);
      setActiveTabId("");
      return;
    }

    const storagesSet = new Set(storages.map((storage) => storage.id));
    let restoredTabs: TabState[] = [];
    let restoredActiveTabId = "";

    try {
      const raw = localStorage.getItem(WORKSPACE_STATE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PersistedWorkspaceState;
        const candidateTabs = Array.isArray(parsed.tabs) ? parsed.tabs : [];
        restoredTabs = candidateTabs
          .filter((tab) => tab && typeof tab.storageId === "string" && storagesSet.has(tab.storageId))
          .map((tab) => ({
            ...tab,
            currentPath: tab.currentPath || "/",
            selectedPaths: Array.isArray(tab.selectedPaths) ? tab.selectedPaths : [],
            viewMode: tab.viewMode === "grid" ? "grid" : "list"
          }));
        restoredActiveTabId = typeof parsed.activeTabId === "string" ? parsed.activeTabId : "";
      }
    } catch {
      restoredTabs = [];
      restoredActiveTabId = "";
    }

    if (restoredTabs.length === 0) {
      const fallback = createTab(storages[0].id);
      restoredTabs = [fallback];
      restoredActiveTabId = fallback.id;
    } else if (!restoredTabs.some((tab) => tab.id === restoredActiveTabId)) {
      restoredActiveTabId = restoredTabs[0].id;
    }

    hasRestoredWorkspace.current = true;
    setTabs(restoredTabs);
    setActiveTabId(restoredActiveTabId);
  }, [storages, currentUser]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }
    void loadEntries();
  }, [loadEntries, currentUser]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }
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
  }, [storages, currentUser]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }
    if (!debouncedSearch.trim()) {
      setSearchResults([]);
      return;
    }

    const controller = new AbortController();
    void searchEntries(debouncedSearch, searchScope, controller.signal).then(setSearchResults).catch(() => {
      setSearchResults([]);
    });

    return () => controller.abort();
  }, [debouncedSearch, searchScope, currentUser]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase();
      const isTypingTarget =
        tagName === "input" ||
        tagName === "textarea" ||
        tagName === "select" ||
        Boolean(target?.isContentEditable);

      if (isTypingTarget) {
        return;
      }

      if (event.altKey && event.key === "ArrowUp") {
        event.preventDefault();
        if (!activeTab) return;
        navigate(activeTab.storageId, parentPath(activeTab.currentPath));
        return;
      }

      if (event.key === "F5") {
        event.preventDefault();
        void loadEntries();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        if (!activeTab) return;
        setTabs((current) =>
          current.map((tab) =>
            tab.id === activeTab.id ? { ...tab, selectedPaths: entries.map((entry) => entry.path) } : tab
          )
        );
        return;
      }

      if (event.key === "Delete" && selectedEntries.length > 0) {
        event.preventDefault();
        setBulkDeleteTargets(selectedEntries);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentUser, activeTab, entries, loadEntries, selectedEntries]);

  useTasksStream({
    enabled: Boolean(currentUser),
    onSnapshot: setTasks,
    onUpdate: (task) => {
      setTasks((current) => {
        const index = current.findIndex((item) => item.id === task.id);
        if (index === -1) return [task, ...current];
        const cloned = [...current];
        cloned[index] = task;
        return cloned;
      });
      if (task.type === "folder-size-scan" && task.storageId && task.sourcePath) {
        if (task.status === "completed") {
          applyFolderSize(task.storageId, task.sourcePath, task.progress.totalBytes);
        } else if (task.status === "failed" || task.status === "cancelled") {
          markFolderSizeUnavailable(task.storageId, task.sourcePath);
        }
      }
    }
  });

  if (isAuthLoading) {
    return (
      <div className="flex h-[100dvh] items-center justify-center overflow-auto overscroll-contain" style={{ color: "var(--text-main)" }}>
        <p>{t("loading")}</p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="flex h-[100dvh] items-center justify-center overflow-auto overscroll-contain p-4" style={{ color: "var(--text-main)" }}>
        <form
          className="w-full max-w-md rounded-2xl border p-6 shadow-pop"
          style={{ background: "var(--bg-panel)", borderColor: "var(--border-main)" }}
          onSubmit={async (event) => {
            event.preventDefault();
            setLoginError("");
            try {
              const result = await authLogin(loginUsername, loginPassword);
              const me = await authMe();
              setCurrentUser(result.username);
              setThemeMode(me.theme.mode);
              applyTheme(me.theme.mode);
            } catch (error) {
              setLoginError(error instanceof Error ? error.message : "Login failed");
            }
          }}
        >
          <h1 className="mb-1 font-display text-2xl">{t("appName")}</h1>
          <p className="mb-4 text-sm" style={{ color: "var(--text-muted)" }}>
            {t("adminLogin")}
          </p>
          <label className="mb-2 block text-sm">{t("username")}</label>
          <input
            className="mb-3 w-full rounded-lg border px-3 py-2"
            style={{ borderColor: "var(--border-main)", background: "var(--bg-main)", color: "var(--text-main)" }}
            value={loginUsername}
            onChange={(event) => setLoginUsername(event.target.value)}
            autoComplete="username"
          />
          <label className="mb-2 block text-sm">{t("password")}</label>
          <input
            className="mb-3 w-full rounded-lg border px-3 py-2"
            style={{ borderColor: "var(--border-main)", background: "var(--bg-main)", color: "var(--text-main)" }}
            type="password"
            value={loginPassword}
            onChange={(event) => setLoginPassword(event.target.value)}
            autoComplete="current-password"
          />
          {loginError ? (
            <p className="mb-3 text-sm text-rose-500">{loginError}</p>
          ) : null}
          <button className="w-full rounded-xl px-4 py-2 font-semibold text-white" style={{ background: "var(--accent-main)" }}>
            {t("signIn")}
          </button>
        </form>
      </div>
    );
  }

  const navigate = (storageId: string, path: string): void => {
    if (!activeTab) {
      const tab = { ...createTab(storageId), currentPath: path };
      setTabs((current) => [...current, tab]);
      setActiveTabId(tab.id);
      return;
    }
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

  const openInNewTab = (storageId: string, path: string): void => {
    const tab = { ...createTab(storageId), currentPath: path };
    setTabs((current) => [...current, tab]);
    setActiveTabId(tab.id);
  };

  const nonCompletedTasks = tasks.filter((task) => task.status === "running" || task.status === "queued");

  const joinPath = (basePath: string, name: string): string => {
    const root = basePath === "/" ? "" : basePath.replace(/\/$/, "");
    return `${root}/${name}`;
  };

  const uploadFiles = async (files: FileList | null): Promise<void> => {
    if (!activeTab || !files || files.length === 0) {
      return;
    }

    await executeAction(async () => {
      const formData = new FormData();
      for (const file of Array.from(files)) {
        formData.append("files", file, file.name);
      }

      const response = await fetch(
        `/api/fs/upload?storageId=${encodeURIComponent(activeTab.storageId)}&path=${encodeURIComponent(activeTab.currentPath)}`,
        {
          method: "POST",
          body: formData
        }
      );

      if (!response.ok) {
        throw new Error(await response.text());
      }

      await response.json();
      await loadEntries();
      setTasksOpen(true);
    }, {
      successMessage: `Upload queued for ${files.length} file(s)`,
      errorMessage: "Failed to upload files"
    });
  };

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden" style={{ color: "var(--text-main)" }}>
      <div className="flex items-center justify-between border-b px-3 py-2" style={{ borderColor: "var(--border-main)", background: "var(--bg-panel)" }}>
        <div className="text-sm" style={{ color: "var(--text-muted)" }}>
          {t("signedInAs")} <strong style={{ color: "var(--text-main)" }}>{currentUser}</strong>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="rounded border px-2 py-1 text-sm"
            style={{ borderColor: "var(--border-main)", background: "var(--bg-main)", color: "var(--text-main)" }}
            value={themeMode}
            onChange={async (event) => {
              const mode = event.target.value as ThemeMode;
              setThemeMode(mode);
              applyTheme(mode);
              await saveThemeMode(mode);
            }}
          >
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="system">System</option>
          </select>
          <button
            className="rounded border px-2 py-1 text-sm"
            style={{ borderColor: "var(--border-main)", background: "var(--bg-main)", color: "var(--text-main)" }}
            onClick={async () => {
              await authLogout();
              hasRestoredWorkspace.current = false;
              setCurrentUser(null);
              setStorages([]);
              setTabs([]);
              setEntries([]);
            }}
          >
            {t("logout")}
          </button>
        </div>
      </div>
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
        storages={storages}
        results={searchResults}
        tasksCount={nonCompletedTasks.length}
        onToggleTasks={() => setTasksOpen((value) => !value)}
        onResultClick={(result) => {
          navigate(result.storageId, result.entry.type === "folder" ? result.entry.path : result.entry.path.split("/").slice(0, -1).join("/") || "/");
          setSearchQuery("");
        }}
      />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <Sidebar
          storages={storages}
          activeStorageId={activeStorage?.id ?? ""}
          onNavigate={navigate}
          onOpenInNewTab={openInNewTab}
          onAddStorage={() => setShowAddStorageWizard(true)}
          onEditStorage={(storage) => setEditingStorage(storage)}
          onDeleteStorage={(storage) => setDeleteStorageTarget(storage)}
          onMoveStorage={(storage, direction) => {
            const currentIndex = storages.findIndex((item) => item.id === storage.id);
            if (currentIndex === -1) return;
            const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
            if (targetIndex < 0 || targetIndex >= storages.length) return;

            const reorderedIds = storages.map((item) => item.id);
            const [moved] = reorderedIds.splice(currentIndex, 1);
            reorderedIds.splice(targetIndex, 0, moved);

            void executeAction(async () => {
              const nextStorages = await reorderStorages(reorderedIds);
              setStorages(nextStorages);
            }, {
              successMessage: "Storage order updated",
              errorMessage: "Failed to update storage order"
            });
          }}
          onRemovePin={(storageId, pinId, label) => {
            void executeAction(async () => {
              await deleteStoragePin(storageId, pinId);
              await refreshStorages();
            }, {
              successMessage: `Unpinned ${label}`,
              errorMessage: `Failed to unpin ${label}`
            });
          }}
          onRenamePin={(storageId, path, currentLabel) => {
            setRenamePinTarget({ storageId, path, label: currentLabel });
          }}
        />

        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-3">
          <div className="ui-panel ui-border mb-3 flex flex-col gap-2 rounded-xl border p-2 text-sm md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <strong>{activeStorage?.name ?? "No storage"}</strong>
              <div className="mt-1 flex flex-wrap items-center gap-1 text-xs">
                {pathSegments.map((segment, index) => {
                  const isLast = index === pathSegments.length - 1;
                  return (
                    <span key={segment.path} className="inline-flex items-center gap-1">
                      <button
                        className={isLast ? "font-semibold" : "ui-muted underline-offset-2 hover:underline"}
                        onClick={() => {
                          if (!activeStorage) return;
                          navigate(activeStorage.id, segment.path);
                        }}
                        disabled={!activeStorage}
                      >
                        {segment.label}
                      </button>
                      {!isLast ? <span className="ui-muted">/</span> : null}
                    </span>
                  );
                })}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {activeActionCount > 0 ? (
                <span className="inline-flex items-center rounded-full bg-amber-500 px-2 py-1 text-xs font-semibold text-black">
                  #{activeActionCount}
                </span>
              ) : null}
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => {
                  if (!activeTab) return;
                  navigate(activeTab.storageId, parentPath(activeTab.currentPath));
                }}
                disabled={!activeTab || normalizePath(activeTab.currentPath) === "/" || activeActionCount > 0}
              >
                Up
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => {
                  uploadInputRef.current?.click();
                }}
                disabled={!activeTab || activeActionCount > 0}
              >
                Upload
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => {
                  const target = selectedEntries[0];
                  if (!target) {
                    return;
                  }
                  const zipFlag = target.type === "folder" ? "&zip=1" : "";
                  const url = `/api/fs/download?storageId=${encodeURIComponent(target.storageId)}&path=${encodeURIComponent(target.path)}${zipFlag}`;
                  window.open(url, "_blank", "noopener,noreferrer");
                }}
                disabled={selectedEntries.length !== 1 || activeActionCount > 0}
              >
                Download Selected
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => {
                  if (!selectedArchive) {
                    return;
                  }
                  setExtractArchiveRequest({
                    storageId: selectedArchive.storageId,
                    archivePath: selectedArchive.path,
                    destinationPath: activeTab?.currentPath ?? "/"
                  });
                }}
                disabled={!selectedArchive || activeActionCount > 0}
              >
                Extract Selected
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => {
                  if (!activeTab) {
                    return;
                  }
                  void executeAction(async () => {
                    const report = await validateSizes(activeTab.storageId, activeTab.currentPath);
                    await loadEntries();
                    pushToast(
                      `Validated ${report.totalEntries} items (${report.totalFiles} files, ${report.totalFolders} folders)`,
                      "info"
                    );
                  }, {
                    errorMessage: "Failed to validate sizes"
                  });
                }}
                disabled={!activeTab || activeActionCount > 0}
              >
                Validate Sizes
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => {
                  void loadEntries();
                }}
                disabled={!activeTab || activeActionCount > 0}
              >
                Refresh
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => setShowCreateFolderPrompt(true)}
                disabled={activeActionCount > 0}
              >
                New Folder
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => setShowPinFolderPrompt(true)}
                disabled={activeActionCount > 0}
              >
                Pin Current Folder
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => {
                  void executeAction(async () => {
                    for (const folder of selectedFolders) {
                      await apiSend(`/api/storages/${folder.storageId}/pins`, "POST", {
                        path: folder.path,
                        label: folder.name
                      });
                    }
                    await refreshStorages();
                  }, {
                    successMessage: `Pinned ${selectedFolders.length} folder(s)`,
                    errorMessage: "Failed to pin selected folders"
                  });
                }}
                disabled={activeActionCount > 0 || selectedFolders.length === 0}
              >
                Bulk Pin ({selectedFolders.length})
              </button>
              <button
                className="rounded border border-rose-500/60 bg-rose-500/10 px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => setBulkDeleteTargets(selectedEntries)}
                disabled={activeActionCount > 0 || selectedEntries.length === 0}
              >
                Bulk Delete ({selectedEntries.length})
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => {
                  if (!activeTab) return;
                  setTabs((current) =>
                    current.map((tab) =>
                      tab.id === activeTab.id ? { ...tab, selectedPaths: entries.map((entry) => entry.path) } : tab
                    )
                  );
                }}
                disabled={activeActionCount > 0 || !activeTab || entries.length === 0}
              >
                Select All ({entries.length})
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() => {
                  if (!activeTab) return;
                  setTabs((current) =>
                    current.map((tab) => (tab.id === activeTab.id ? { ...tab, selectedPaths: [] } : tab))
                  );
                }}
                disabled={activeActionCount > 0 || !activeTab || selectedEntries.length === 0}
              >
                Clear Selection
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() =>
                  setBulkTransferRequest({
                    mode: "copy"
                  })
                }
                disabled={activeActionCount > 0 || selectedEntries.length === 0 || !activeTab}
              >
                Bulk Copy ({selectedEntries.length})
              </button>
              <button
                className="ui-border rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={() =>
                  setBulkTransferRequest({
                    mode: "move"
                  })
                }
                disabled={activeActionCount > 0 || selectedEntries.length === 0 || !activeTab}
              >
                Bulk Move ({selectedEntries.length})
              </button>
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  const files = event.target.files;
                  void uploadFiles(files);
                  event.target.value = "";
                }}
              />
            </div>
          </div>

          <ExplorerTable
            entries={entries}
            loading={loadingEntries}
            error={entriesError}
            selectedPaths={selectedPaths}
            activeActionsCount={activeActionCount}
            actionsBusy={activeActionCount > 0}
            unavailableSizeKeys={unavailableSizes}
            onRetry={() => {
              void loadEntries();
            }}
            onOpen={onOpenEntry}
            onSelect={(entry, multi) => {
              if (!activeTab) return;
              setTabs((current) =>
                current.map((tab) => {
                  if (tab.id !== activeTab.id) {
                    return tab;
                  }
                  if (!multi) {
                    return { ...tab, selectedPaths: [entry.path] };
                  }
                  const exists = tab.selectedPaths.includes(entry.path);
                  return {
                    ...tab,
                    selectedPaths: exists
                      ? tab.selectedPaths.filter((path) => path !== entry.path)
                      : [...tab.selectedPaths, entry.path]
                  };
                })
              );
            }}
            onPinFolder={async (entry) => {
              await executeAction(async () => {
                await apiSend(`/api/storages/${entry.storageId}/pins`, "POST", {
                  path: entry.path,
                  label: entry.name
                });
                await refreshStorages();
              }, {
                successMessage: `Pinned ${entry.name}`,
                errorMessage: `Failed to pin ${entry.name}`
              });
            }}
            onDelete={(entry) => setDeleteTarget(entry)}
          />
        </main>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete item"
        message={deleteTarget ? `Delete ${deleteTarget.name}? This action cannot be undone.` : ""}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          await executeAction(async () => {
            await apiSend("/api/fs/delete", "POST", { storageId: deleteTarget.storageId, path: deleteTarget.path });
            await loadEntries();
          }, {
            successMessage: `Deleted ${deleteTarget.name}`,
            errorMessage: `Failed to delete ${deleteTarget.name}`
          });
          setDeleteTarget(null);
        }}
      />

      <ConfirmDialog
        open={bulkDeleteTargets.length > 0}
        title="Delete selected items"
        message={`Delete ${bulkDeleteTargets.length} selected item(s)? This action cannot be undone.`}
        onClose={() => setBulkDeleteTargets([])}
        onConfirm={async () => {
          const targets = [...bulkDeleteTargets];
          await executeAction(async () => {
            for (const entry of targets) {
              await apiSend("/api/fs/delete", "POST", { storageId: entry.storageId, path: entry.path });
            }
            await loadEntries();
          }, {
            successMessage: `Deleted ${targets.length} item(s)`,
            errorMessage: "Failed to delete selected items"
          });
          setBulkDeleteTargets([]);
          if (activeTab) {
            setTabs((current) =>
              current.map((tab) => (tab.id === activeTab.id ? { ...tab, selectedPaths: [] } : tab))
            );
          }
        }}
      />

      <BaseModal title="File Preview" open={Boolean(previewTarget)} onClose={() => setPreviewTarget(null)}>
        <p className="text-sm">
          Preview for <strong>{previewTarget?.name}</strong>
        </p>
        {previewTarget ? (
          <a
            className="mt-3 inline-block rounded bg-emerald-700 px-3 py-2 text-white"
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
          await executeAction(async () => {
            await apiSend(`/api/tasks/${taskId}/cancel`, "POST");
          }, {
            successMessage: "Task canceled",
            errorMessage: "Failed to cancel task"
          });
        }}
        onRetry={async (taskId) => {
          await executeAction(async () => {
            await apiSend(`/api/tasks/${taskId}/retry`, "POST");
          }, {
            successMessage: "Task retried",
            errorMessage: "Failed to retry task"
          });
        }}
        onClearCompleted={async () => {
          await executeAction(async () => {
            await apiSend("/api/tasks/completed", "DELETE");
            pushToast("Completed tasks cleared", "info");
          }, {
            errorMessage: "Failed to clear completed tasks"
          });
        }}
      />

      <AddStorageWizard
        open={showAddStorageWizard}
        drivers={drivers}
        loadingDrivers={driversLoading}
        onClose={() => setShowAddStorageWizard(false)}
        onTest={testStorageConfig}
        onSave={async (payload) => {
          await executeAction(async () => {
            const created = await createStorage(payload);
            await refreshStorages();
            const tab = createTab(created.id);
            setTabs((current) => [...current, tab]);
            setActiveTabId(tab.id);
          }, {
            successMessage: "Storage saved",
            errorMessage: "Failed to save storage"
          });
        }}
      />

      <EditStorageDialog
        open={Boolean(editingStorage)}
        storage={editingStorage}
        drivers={drivers}
        onClose={() => setEditingStorage(null)}
        onSave={async (storageId, patch) => {
          await executeAction(async () => {
            await updateStorage(storageId, patch as Record<string, unknown>);
            await refreshStorages();
            setTabs((current) =>
              current.map((tab) =>
                tab.storageId === storageId
                  ? { ...tab, currentPath: "/", selectedPaths: [] }
                  : tab
              )
            );
          }, {
            successMessage: "Storage updated",
            errorMessage: "Failed to update storage",
            rethrow: true
          });
          setEditingStorage(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteStorageTarget)}
        title="Delete storage"
        message={
          deleteStorageTarget
            ? `Delete storage ${deleteStorageTarget.name}? Tabs that use it will be closed.`
            : ""
        }
        onClose={() => setDeleteStorageTarget(null)}
        onConfirm={async () => {
          if (!deleteStorageTarget) return;
          const targetId = deleteStorageTarget.id;

          await executeAction(async () => {
            await deleteStorage(targetId);
            const refreshedStorages = await listStorages();
            setStorages(refreshedStorages);

            let computedActiveTabId = activeTabId;
            setTabs((current) => {
              const remaining = current.filter((tab) => tab.storageId !== targetId);
              if (remaining.length > 0) {
                if (!remaining.some((tab) => tab.id === activeTabId)) {
                  computedActiveTabId = remaining[0].id;
                }
                return remaining;
              }

              if (refreshedStorages[0]) {
                const fallback = createTab(refreshedStorages[0].id);
                computedActiveTabId = fallback.id;
                return [fallback];
              }

              computedActiveTabId = "";
              setEntries([]);
              return [];
            });

            setActiveTabId(computedActiveTabId);
            setEditingStorage((current) => (current?.id === targetId ? null : current));
          }, {
            successMessage: "Storage deleted",
            errorMessage: "Failed to delete storage"
          });

          setDeleteStorageTarget(null);
        }}
      />

      <PromptDialog
        open={showCreateFolderPrompt}
        title="Create folder"
        label="Folder name"
        placeholder="e.g. Documents"
        confirmLabel="Create"
        onClose={() => setShowCreateFolderPrompt(false)}
        onConfirm={async (folderName) => {
          if (!activeTab) {
            setShowCreateFolderPrompt(false);
            return;
          }
          if (folderName === "." || folderName === "..") {
            throw new Error("Folder name cannot be . or ..");
          }
          if (/[/\\]/.test(folderName)) {
            throw new Error("Folder name cannot include / or \\");
          }
          const target = `${activeTab.currentPath.replace(/\/$/, "")}/${folderName}`;
          await executeAction(async () => {
            await apiSend("/api/fs/mkdir", "POST", { storageId: activeTab.storageId, path: target });
          }, {
            successMessage: `Folder ${folderName} created`,
            errorMessage: `Failed to create folder ${folderName}`,
            rethrow: true
          });
          setShowCreateFolderPrompt(false);
          await loadEntries();
        }}
      />

      <PromptDialog
        open={showPinFolderPrompt}
        title="Pin current folder"
        label="Pin label"
        placeholder="Friendly name"
        initialValue={activeTab?.currentPath ?? "/"}
        confirmLabel="Pin"
        onClose={() => setShowPinFolderPrompt(false)}
        onConfirm={async (label) => {
          if (!activeTab) {
            setShowPinFolderPrompt(false);
            return;
          }
          await executeAction(async () => {
            await apiSend(`/api/storages/${activeTab.storageId}/pins`, "POST", {
              path: activeTab.currentPath,
              label
            });
          }, {
            successMessage: `Pinned ${label}`,
            errorMessage: `Failed to pin ${label}`,
            rethrow: true
          });
          setShowPinFolderPrompt(false);
          await refreshStorages();
        }}
      />

      <PromptDialog
        open={Boolean(renamePinTarget)}
        title="Rename pin"
        label="Pin label"
        placeholder="Friendly name"
        initialValue={renamePinTarget?.label ?? ""}
        confirmLabel="Save"
        onClose={() => setRenamePinTarget(null)}
        onConfirm={async (label) => {
          if (!renamePinTarget) {
            return;
          }
          await executeAction(async () => {
            await apiSend(`/api/storages/${renamePinTarget.storageId}/pins`, "POST", {
              path: renamePinTarget.path,
              label
            });
            await refreshStorages();
          }, {
            successMessage: `Pin renamed to ${label}`,
            errorMessage: `Failed to rename pin ${renamePinTarget.label}`,
            rethrow: true
          });
          setRenamePinTarget(null);
        }}
      />

      <PromptDialog
        open={Boolean(extractArchiveRequest)}
        title="Extract archive"
        label="Destination path"
        placeholder="/target/path"
        initialValue={extractArchiveRequest?.destinationPath ?? activeTab?.currentPath ?? "/"}
        confirmLabel="Extract"
        onClose={() => setExtractArchiveRequest(null)}
        onConfirm={async (destinationPath) => {
          if (!extractArchiveRequest) {
            return;
          }
          await executeAction(async () => {
            await extractArchive(
              extractArchiveRequest.storageId,
              extractArchiveRequest.archivePath,
              destinationPath
            );
            await loadEntries();
            setTasksOpen(true);
          }, {
            successMessage: "Extraction queued",
            errorMessage: "Failed to extract archive",
            rethrow: true
          });
          setExtractArchiveRequest(null);
        }}
      />

      <BulkTransferDialog
        open={Boolean(bulkTransferRequest)}
        mode={bulkTransferRequest?.mode ?? "copy"}
        selectedCount={selectedEntries.length}
        storages={storages}
        initialStorageId={activeTab?.storageId ?? storages[0]?.id ?? ""}
        initialPath={activeTab?.currentPath ?? "/"}
        onClose={() => setBulkTransferRequest(null)}
        onConfirm={async (destinationStorageId, destinationPath) => {
          if (!bulkTransferRequest || !activeTab || selectedEntries.length === 0) {
            setBulkTransferRequest(null);
            return;
          }

          const mode = bulkTransferRequest.mode;
          const opPath = mode === "move" ? "/api/fs/move" : "/api/fs/copy";
          const normalizedDestination = destinationPath.trim() || "/";
          const targets = [...selectedEntries];

          for (const entry of targets) {
            if (destinationStorageId === activeTab.storageId && joinPath(normalizedDestination, entry.name) === entry.path) {
              throw new Error(`Destination for ${entry.name} matches source path`);
            }
          }

          await executeAction(async () => {
            for (const entry of targets) {
              await apiSend(opPath, "POST", {
                sourceStorageId: activeTab.storageId,
                sourcePath: entry.path,
                destinationStorageId,
                destinationPath: joinPath(normalizedDestination, entry.name)
              });
            }
            if (mode === "move") {
              setTabs((current) =>
                current.map((tab) => (tab.id === activeTab.id ? { ...tab, selectedPaths: [] } : tab))
              );
            }
            await loadEntries();
            setTasksOpen(true);
          }, {
            successMessage: `${mode === "move" ? "Move" : "Copy"} queued for ${targets.length} item(s)`,
            errorMessage: `Failed to ${mode} selected items`,
            rethrow: true
          });

          setBulkTransferRequest(null);
        }}
      />

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((current) => current.filter((toast) => toast.id !== id))}
      />
    </div>
  );
};
