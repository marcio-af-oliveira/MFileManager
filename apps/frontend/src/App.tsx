import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import type {
  DetailsColumn,
  DriverMetadata,
  FileSystemEntry,
  GroupBy,
  SearchResult,
  SortDir,
  SortKey,
  StorageConfig,
  TabState,
  TaskItem,
  ViewMode
} from "@mfm/shared";
import {
  apiSend,
  authLogin,
  authLogout,
  authMe,
  backupEntry,
  compressEntries,
  createFile,
  createStorage,
  bulkTransferEntries,
  deleteStorage,
  deleteStoragePin,
  deleteTask,
  extractArchive,
  fetchTasks,
  fetchIntegrations,
  listEntries,
  reorderStorages,
  listStorageDrivers,
  listStorages,
  requestFolderSize,
  renameEntry,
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
import { ViewMenu } from "./components/explorer/ViewMenu";
import { ToolbarButton, ToolbarGroup, ToolbarSeparator } from "./components/explorer/ToolbarButton";
import { FileViewerModal } from "./components/viewer/FileViewerModal";
import {
  ArchiveIcon,
  ClearSelectionIcon,
  CopyIcon,
  DownloadIcon,
  FilePlusIcon,
  FolderPlusIcon,
  MenuIcon,
  MoveIcon,
  PencilIcon,
  PinIcon,
  RefreshIcon,
  SearchIcon,
  SquareCheckIcon,
  TrashIcon,
  UploadIcon,
  ValidateIcon,
  ZipIcon
} from "./components/icons/AppIcons";
import { ConfirmDialog } from "./components/ui/ConfirmDialog";
import { BaseModal } from "./components/ui/BaseModal";
import { TasksZone } from "./components/layout/TasksZone";
import { AccentContour } from "./components/ui/AccentContour";
import { t } from "./lib/i18n";
import { isArchiveName } from "./lib/file-kind";
import { applySelection, readOpenMode, writeOpenMode, type OpenMode } from "./lib/selection";
import {
  DEFAULT_VIEW_MODE,
  ICON_SIZES,
  VIEW_MODES,
  clampIconSize,
  isZoomableMode,
  layoutFromView,
  loadFolderView,
  migrateViewMode,
  modeForIconSize,
  saveFolderView,
  type FolderView
} from "./lib/views";
import { groupEntries, sortEntries } from "./lib/listing";
import { uniqueCopyName } from "./lib/paste";
import { detectTemplate, templateView, type TemplateId } from "./lib/templates";
import { AddStorageWizard } from "./components/ui/AddStorageWizard";
import { EditStorageDialog } from "./components/ui/EditStorageDialog";
import { FolderPickerDialog } from "./components/ui/FolderPickerDialog";
import { PromptDialog } from "./components/ui/PromptDialog";
import { PasteConflictDialog } from "./components/ui/PasteConflictDialog";
import { ToastStack } from "./components/ui/ToastStack";
import { documentTitle, sanitizeRestoredTitle } from "./lib/tabs";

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
}

interface CompressRequest {
  storageId: string;
  paths: string[];
}

interface PersistedWorkspaceState {
  tabs: TabState[];
  activeTabId: string;
}

const WORKSPACE_STATE_KEY = "mfm_workspace_state_v1";

const folderSizeKey = (storageId: string, path: string): string => `${storageId}:${path}`;

const createTab = (storageId: string): TabState => ({
  id: nanoid(),
  pinned: false,
  storageId,
  currentPath: "/",
  selectedPaths: [],
  scrollTop: 0,
  viewMode: DEFAULT_VIEW_MODE
});

export const App = (): JSX.Element => {
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<string | null>(null);
  const [onlyOfficeEnabled, setOnlyOfficeEnabled] = useState(false);
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [openMode, setOpenMode] = useState<OpenMode>(readOpenMode);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const selectionAnchorRef = useRef<string | undefined>(undefined);

  const [storages, setStorages] = useState<StorageConfig[]>([]);
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("");
  const [entries, setEntries] = useState<FileSystemEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [entriesError, setEntriesError] = useState<string | null>(null);
  const [unavailableSizes, setUnavailableSizes] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [searchKind, setSearchKind] = useState("all");
  const [searchExt, setSearchExt] = useState("");
  const [searchScope, setSearchScope] = useState("all");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchScopesPending, setSearchScopesPending] = useState<Set<string>>(() => new Set());
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [tasksOpen, setTasksOpen] = useState(
    () => localStorage.getItem("mfm_tasks_open") === "true"
  );
  const [deleteTarget, setDeleteTarget] = useState<FileSystemEntry | null>(null);
  const [renameTarget, setRenameTarget] = useState<FileSystemEntry | null>(null);
  // Clipboard for the right-click Copy/Cut → Paste flow. In-memory only: it clears on reload.
  // A "cut" paste runs /api/fs/move (cross-server capable) and consumes the clipboard on success.
  const [clipboard, setClipboard] = useState<{ entry: FileSystemEntry; mode: "copy" | "cut" } | null>(null);
  const [pasteConflict, setPasteConflict] = useState<{ entry: FileSystemEntry; destinationPath: string; mode: "copy" | "cut" } | null>(null);
  const [previewTarget, setPreviewTarget] = useState<FileSystemEntry | null>(null);
  const [drivers, setDrivers] = useState<DriverMetadata[]>([]);
  const [driversLoading, setDriversLoading] = useState(false);
  const [showAddStorageWizard, setShowAddStorageWizard] = useState(false);
  const [editingStorage, setEditingStorage] = useState<StorageConfig | null>(null);
  const [deleteStorageTarget, setDeleteStorageTarget] = useState<StorageConfig | null>(null);
  const [renamePinTarget, setRenamePinTarget] = useState<RenamePinTarget | null>(null);
  const [showCreateFolderPrompt, setShowCreateFolderPrompt] = useState(false);
  const [showCreateFilePrompt, setShowCreateFilePrompt] = useState(false);
  const [showPinFolderPrompt, setShowPinFolderPrompt] = useState(false);
  const [bulkDeleteTargets, setBulkDeleteTargets] = useState<FileSystemEntry[]>([]);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [folderFilter, setFolderFilter] = useState("");
  const [bulkTransferRequest, setBulkTransferRequest] = useState<BulkTransferRequest | null>(null);
  const [extractArchiveRequest, setExtractArchiveRequest] = useState<ExtractArchiveRequest | null>(null);
  const [compressRequest, setCompressRequest] = useState<CompressRequest | null>(null);
  const [activeActionCount, setActiveActionCount] = useState(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const hasRestoredWorkspace = useRef(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const debouncedSearch = useDebouncedValue(searchQuery, 180);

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
    return isArchiveName(entry.name) ? entry : null;
  }, [selectedEntries]);
  const sortKey: SortKey = activeTab?.sortKey ?? "name";
  const sortDir: SortDir = activeTab?.sortDir ?? "asc";
  const groupBy: GroupBy = activeTab?.groupBy ?? "none";
  const hiddenColumns: DetailsColumn[] = activeTab?.hiddenColumns ?? [];
  const groupedEntries = useMemo(() => {
    const needle = folderFilter.trim().toLowerCase();
    const visible = needle
      ? entries.filter((entry) => entry.name.toLowerCase().includes(needle))
      : entries;
    return groupEntries(sortEntries(visible, sortKey, sortDir), groupBy);
  }, [entries, sortKey, sortDir, groupBy, folderFilter]);
  // Items in collapsed groups are hidden, so they are not selected by Select All or Ctrl+A.
  const visibleEntries = useMemo(
    () => groupedEntries.flatMap((group) => (collapsedGroups.has(group.id) ? [] : group.items)),
    [groupedEntries, collapsedGroups]
  );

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

  const loadEntries = useCallback(async (options?: { refreshSizes?: boolean }) => {
    if (activeStorageId === null || activePath === null) return;
    setLoadingEntries(true);
    setEntriesError(null);
    try {
      const data = await listEntries(activeStorageId, activePath);
      setEntries(data);

      // A folder without a saved view gets a template from its contents. Every user change is saved, so this only touches untouched folders.
      if (!loadFolderView(activeStorageId, activePath)) {
        const template = templateView(detectTemplate(activePath, data));
        setTabs((current) =>
          current.map((tab) =>
            tab.storageId === activeStorageId && tab.currentPath === activePath
              ? { ...tab, ...layoutFromView(template) }
              : tab
          )
        );
      }

      // Folders without a saved size are scanned in the background. Refresh rescans every folder.
      const foldersToResolve = data.filter(
        (entry) => entry.type === "folder" && (options?.refreshSizes === true || entry.sizeBytes === null)
      );
      for (const folder of foldersToResolve) {
        requestFolderSize(folder.storageId, folder.path, options?.refreshSizes === true)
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
      } catch {
        setCurrentUser(null);
      } finally {
        setIsAuthLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!currentUser) {
      return;
    }
    void refreshStorages();
    void fetchTasks().then(setTasks);
    void fetchIntegrations()
      .then((integrations) => {
        setOnlyOfficeEnabled(integrations.onlyoffice.enabled);
      })
      .catch(() => {
        setOnlyOfficeEnabled(false);
      });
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
            title: sanitizeRestoredTitle(tab.title),
            currentPath: tab.currentPath || "/",
            selectedPaths: Array.isArray(tab.selectedPaths) ? tab.selectedPaths : [],
            ...layoutFromView(loadFolderView(tab.storageId, tab.currentPath) ?? { mode: migrateViewMode(tab.viewMode), iconSize: tab.iconSize })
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
    document.title = documentTitle(activeTab, activeStorage ?? undefined, t("appName"));
  }, [activeTab, activeStorage]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }
    void loadEntries();
  }, [loadEntries, currentUser]);

  const activeViewMode: ViewMode = activeTab?.viewMode ?? DEFAULT_VIEW_MODE;
  const activeIconSize = activeTab?.iconSize ?? ICON_SIZES[activeViewMode] ?? 96;

  useEffect(() => {
    setCollapsedGroups(new Set());
    setFolderFilter("");
  }, [activeStorageId, activePath]);

  // Saves the whole layout of the active folder (mode, zoom, sort, group, columns) and applies it to the tab.
  const updateActiveLayout = (patch: Partial<FolderView>): void => {
    if (!activeTab) return;
    const { mode, ...layout } = {
      mode: activeViewMode,
      iconSize: activeTab.iconSize,
      sortKey: activeTab.sortKey,
      sortDir: activeTab.sortDir,
      groupBy: activeTab.groupBy,
      hiddenColumns: activeTab.hiddenColumns,
      ...patch
    } satisfies FolderView;
    setTabs((current) => current.map((tab) => (tab.id === activeTab.id ? { ...tab, viewMode: mode, ...layout } : tab)));
    saveFolderView(activeTab.storageId, activeTab.currentPath, { mode, ...layout });
  };

  const onViewModeChange = (mode: ViewMode): void => updateActiveLayout({ mode, iconSize: ICON_SIZES[mode] ?? activeTab?.iconSize });

  const onIconSizeChange = (size: number): void => {
    const clamped = clampIconSize(size);
    updateActiveLayout({ mode: modeForIconSize(clamped), iconSize: clamped });
  };

  const onSortHeader = (key: SortKey): void => {
    updateActiveLayout({ sortKey: key, sortDir: key === sortKey && sortDir === "asc" ? "desc" : "asc" });
  };

  const onSortChange = (key: SortKey, dir: SortDir): void => updateActiveLayout({ sortKey: key, sortDir: dir });

  const onGroupByChange = (value: GroupBy): void => updateActiveLayout({ groupBy: value });

  const onToggleColumn = (column: DetailsColumn): void => {
    updateActiveLayout({
      hiddenColumns: hiddenColumns.includes(column)
        ? hiddenColumns.filter((item) => item !== column)
        : [...hiddenColumns, column]
    });
  };

  const onApplyTemplate = (id: TemplateId): void => updateActiveLayout(templateView(id));

  const onToggleGroup = (id: string): void => {
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  // Selects every item in the group, or clears them when they are all already selected.
  const onSelectGroup = (paths: string[]): void => {
    if (!activeTab) return;
    const inGroup = new Set(paths);
    const allSelected = paths.every((path) => activeTab.selectedPaths.includes(path));
    setTabs((current) =>
      current.map((tab) => {
        if (tab.id !== activeTab.id) return tab;
        const others = tab.selectedPaths.filter((path) => !inGroup.has(path));
        return { ...tab, selectedPaths: allSelected ? others : [...others, ...paths] };
      })
    );
  };

  const storageName = (storageId: string): string => storages.find((storage) => storage.id === storageId)?.name ?? storageId;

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
      setSearchScopesPending(new Set());
      return;
    }

    // Query each storage separately so fast storages show results while slow remote ones still run.
    const controller = new AbortController();
    const scopes = searchScope === "all" ? storages.map((storage) => storage.id) : [searchScope];
    setSearchResults([]);
    setSearchScopesPending(new Set(scopes));
    const settle = (scopeId: string, results: SearchResult[]) => {
      if (controller.signal.aborted) {
        return;
      }
      setSearchScopesPending((current) => {
        const next = new Set(current);
        next.delete(scopeId);
        return next;
      });
      setSearchResults((current) => [...current.filter((result) => result.storageId !== scopeId), ...results]);
    };

    for (const scopeId of scopes) {
      const extensions = searchExt
        .split(",")
        .map((ext) => ext.trim().replace(/^\./, ""))
        .filter(Boolean);
      void searchEntries(debouncedSearch, scopeId, controller.signal, searchKind, extensions)
        .then((results) => settle(scopeId, results))
        .catch(() => settle(scopeId, []));
    }

    return () => controller.abort();
  }, [debouncedSearch, searchScope, searchKind, searchExt, currentUser, storages]);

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

      const digit = /^Digit([1-8])$/.exec(event.code);
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && digit) {
        event.preventDefault();
        onViewModeChange(VIEW_MODES[Number(digit[1]) - 1].id);
        return;
      }

      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.code === "Digit0" && isZoomableMode(activeViewMode)) {
        event.preventDefault();
        updateActiveLayout({ mode: activeViewMode, iconSize: ICON_SIZES[activeViewMode] });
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
            tab.id === activeTab.id ? { ...tab, selectedPaths: visibleEntries.map((entry) => entry.path) } : tab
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
  }, [currentUser, activeTab, visibleEntries, loadEntries, selectedEntries]);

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
    },
    onRemove: (taskId) => {
      setTasks((current) => current.filter((item) => item.id !== taskId));
    },
    onFolderSize: ({ storageId, path, sizeBytes, unavailable }) => {
      if (sizeBytes !== null) {
        applyFolderSize(storageId, path, sizeBytes);
      } else if (unavailable) {
        markFolderSizeUnavailable(storageId, path);
      }
    }
  });

  if (isAuthLoading) {
    return (
      <div className="flex h-[100dvh] items-center justify-center overflow-auto overscroll-contain text-text">
        <p>{t("loading")}</p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="flex h-[100dvh] items-center justify-center overflow-auto overscroll-contain p-4 text-text">
        <form
          className="ui-panel ui-border w-full max-w-md rounded-2xl border p-6 shadow-pop"
          onSubmit={async (event) => {
            event.preventDefault();
            setLoginError("");
            try {
              const result = await authLogin(loginUsername, loginPassword);
              setCurrentUser(result.username);
            } catch (error) {
              setLoginError(error instanceof Error ? error.message : "Login failed");
            }
          }}
        >
          <div className="mb-1 flex items-center gap-3">
            <img src="/logo.svg" alt="" aria-hidden="true" className="h-10 w-10" />
            <h1 className="font-display text-2xl">{t("appName")}</h1>
          </div>
          <p className="mb-4 text-sm text-muted">{t("adminLogin")}</p>
          <label className="mb-2 block text-sm">{t("username")}</label>
          <input
            className="ui-input mb-3 w-full rounded-lg border px-3 py-2"
            value={loginUsername}
            onChange={(event) => setLoginUsername(event.target.value)}
            autoComplete="username"
          />
          <label className="mb-2 block text-sm">{t("password")}</label>
          <input
            className="ui-input mb-3 w-full rounded-lg border px-3 py-2"
            type="password"
            value={loginPassword}
            onChange={(event) => setLoginPassword(event.target.value)}
            autoComplete="current-password"
          />
          {loginError ? (
            <p role="alert" className="mb-3 text-sm text-danger">
              {loginError}
            </p>
          ) : null}
          <button className="btn btn-primary h-11 w-full">
            {t("signIn")}
          </button>
        </form>
      </div>
    );
  }

  const navigate = (storageId: string, path: string): void => {
    if (!activeTab) {
      const savedView = loadFolderView(storageId, path);
      const tab = {
        ...createTab(storageId),
        currentPath: path,
        ...layoutFromView(savedView)
      };
      setTabs((current) => [...current, tab]);
      setActiveTabId(tab.id);
      return;
    }
    const savedView = loadFolderView(storageId, path);
    setTabs((current) =>
      current.map((tab) =>
        tab.id === activeTab.id
          ? {
              ...tab,
              storageId,
              currentPath: path,
              ...layoutFromView(savedView)
            }
          : tab
      )
    );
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

  // Sidebar targets are (storage, path) pairs: a tab already showing exactly that
  // location is focused, otherwise a new tab is opened. Sidebar clicks never take
  // over the current tab.
  const openOrFocusTab = (storageId: string, path: string): void => {
    const target = normalizePath(path).replace(/\/+$/, "") || "/";
    const existing = tabs.find(
      (tab) =>
        tab.storageId === storageId && (normalizePath(tab.currentPath).replace(/\/+$/, "") || "/") === target
    );
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }
    const savedView = loadFolderView(storageId, target);
    const tab = {
      ...createTab(storageId),
      currentPath: target,
      ...layoutFromView(savedView)
    };
    setTabs((current) => [...current, tab]);
    setActiveTabId(tab.id);
  };

  const nonCompletedTasks = tasks.filter((task) => task.status === "running" || task.status === "queued");

  const joinPath = (basePath: string, name: string): string => {
    const root = basePath === "/" ? "" : basePath.replace(/\/$/, "");
    return `${root}/${name}`;
  };

  const onCopyEntry = (entry: FileSystemEntry): void => {
    setClipboard({ entry, mode: "copy" });
    pushToast(`Copied ${entry.name}`, "info");
  };

  // Cut marks the entry for a move: its row is dimmed until Paste runs /api/fs/move with it.
  const onCutEntry = (entry: FileSystemEntry): void => {
    setClipboard({ entry, mode: "cut" });
    pushToast(`Cut ${entry.name}`, "info");
  };

  // Right-click Backup: duplicates the file as "<name>.bak" in the same folder.
  const onBackupEntry = (entry: FileSystemEntry): void => {
    void executeAction(async () => {
      await backupEntry(entry.storageId, entry.path);
      await loadEntries();
    }, {
      successMessage: `Backup created: ${entry.name}.bak`,
      errorMessage: `Failed to create backup of ${entry.name}`
    });
  };

  // Copies the clipboard entry (or moves it when cut) into the given destination path.
  // Overwrite removes the existing item first so every driver gets clean replace semantics.
  const runPaste = async (
    entry: FileSystemEntry,
    destinationPath: string,
    overwrite: boolean,
    mode: "copy" | "cut"
  ): Promise<void> => {
    if (!activeTab) {
      return;
    }
    await executeAction(async () => {
      if (overwrite) {
        await apiSend("/api/fs/delete", "POST", { storageId: activeTab.storageId, path: destinationPath });
      }
      await apiSend(mode === "cut" ? "/api/fs/move" : "/api/fs/copy", "POST", {
        sourceStorageId: entry.storageId,
        sourcePath: entry.path,
        destinationStorageId: activeTab.storageId,
        destinationPath
      });
      if (mode === "cut") {
        setClipboard(null);
      }
      await loadEntries();
      setTasksOpen(true);
    }, {
      successMessage: mode === "cut" ? `Moved ${entry.name}` : `Pasted ${entry.name}`,
      errorMessage: mode === "cut" ? `Failed to move ${entry.name}` : `Failed to paste ${entry.name}`
    });
  };

  // Right-click Paste on the empty area: copies (or moves, when cut) the clipboard entry into
  // the current folder, asking first when a same-named item already exists.
  const requestPaste = (): void => {
    if (!activeTab || !clipboard) {
      return;
    }
    const { entry, mode } = clipboard;
    // The guards below compare virtual paths; they only make sense within the storage the
    // entry was copied from — the same path on another storage is a different location.
    const sameStorage = entry.storageId === activeTab.storageId;
    const currentPath = normalizePath(activeTab.currentPath);
    if (sameStorage && entry.type === "folder") {
      const entryRoot = entry.path.replace(/\/+$/, "");
      if (currentPath === entryRoot || currentPath.startsWith(`${entryRoot}/`)) {
        pushToast("Cannot paste a folder into itself", "error");
        return;
      }
    }
    const destinationPath = joinPath(activeTab.currentPath, entry.name);
    if (sameStorage && destinationPath === entry.path) {
      pushToast(`${entry.name} is already in this folder`, "info");
      return;
    }
    if (entries.some((item) => item.name === entry.name)) {
      setPasteConflict({ entry, destinationPath, mode });
      return;
    }
    void runPaste(entry, destinationPath, false, mode);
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
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden text-text">
      <div className="flex items-center justify-between border-b border-border py-1">
        <div className="flex min-w-0 items-center gap-1">
          <button
            className="btn btn-icon btn-sm md:hidden"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label="Toggle storages panel"
            aria-expanded={sidebarOpen}
            title="Storages"
          >
            <MenuIcon className="h-5 w-5" />
          </button>
          <div className="min-w-0 truncate text-sm text-muted">
            <span className="hidden sm:inline">{t("signedInAs")} </span>
            <strong className="text-text">{currentUser}</strong>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button className="btn btn-secondary btn-sm" onClick={() => setSettingsOpen(true)}>
            Settings
          </button>
          <button
            className="btn btn-secondary btn-sm"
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
      <TopBar
        query={searchQuery}
        setQuery={setSearchQuery}
        searchScope={searchScope}
        setSearchScope={setSearchScope}
        searchKind={searchKind}
        setSearchKind={setSearchKind}
        searchExt={searchExt}
        setSearchExt={setSearchExt}
        storages={storages}
        results={searchResults}
        searching={searchScopesPending.size > 0}
        tasksCount={nonCompletedTasks.length}
        onToggleTasks={() => setTasksOpen((value) => !value)}
        onResultClick={(result) => {
          navigate(result.storageId, result.entry.type === "folder" ? result.entry.path : result.entry.path.split("/").slice(0, -1).join("/") || "/");
          setSearchQuery("");
        }}
      />

      <TabBar
        tabs={tabs}
        activeTabId={activeTabId}
        storages={storages}
        onActivate={setActiveTabId}
        onCreate={onCreateTab}
        onClose={(tabId) => {
          const remaining = tabs.filter((tab) => tab.id !== tabId);
          setTabs(remaining);
          if (activeTabId !== tabId) {
            return;
          }
          if (remaining.length > 0) {
            // Activate the first remaining tab; the entries effect reloads for its storage and path.
            setActiveTabId(remaining[0].id);
            return;
          }
          // The last tab is gone: clear the view the closed tab was showing.
          setActiveTabId("");
          setEntries([]);
          setEntriesError(null);
          setUnavailableSizes(new Set());
          setCollapsedGroups(new Set());
        }}
        onDuplicate={(tabId) => {
          const source = tabs.find((tab) => tab.id === tabId);
          if (!source) return;
          const duplicate = { ...source, id: nanoid() };
          setTabs((current) => [...current, duplicate]);
          setActiveTabId(duplicate.id);
        }}
        onTogglePin={(tabId) =>
          setTabs((current) => current.map((tab) => (tab.id === tabId ? { ...tab, pinned: !tab.pinned } : tab)))
        }
        onRename={(tabId, title) =>
          setTabs((current) => current.map((tab) => (tab.id === tabId ? { ...tab, title: title ?? undefined } : tab)))
        }
      />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <Sidebar
          storages={storages}
          activeStorageId={activeStorage?.id ?? ""}
          mobileOpen={sidebarOpen}
          onCloseMobile={() => setSidebarOpen(false)}
          onOpen={(storageId, path) => {
            openOrFocusTab(storageId, path);
            setSidebarOpen(false);
          }}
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
          <div className="mb-2 flex flex-col gap-2 border-b border-border pb-2 text-sm md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              {activeStorage ? (
                <AccentContour
                  as="span"
                  accentColor={activeStorage.accentColor}
                  active
                  className="inline-block rounded-lg border px-2 py-0.5 font-semibold"
                >
                  {activeStorage.name}
                </AccentContour>
              ) : (
                <strong>No storage</strong>
              )}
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
                <span className="tone-warning inline-flex items-center rounded-full px-2 py-1 text-xs font-semibold">
                  #{activeActionCount}
                </span>
              ) : null}
              <label className="ui-input inline-flex items-center gap-1 rounded-md px-2 py-1">
                <SearchIcon className="h-4 w-4 text-muted" />
                <input
                  type="search"
                  value={folderFilter}
                  onChange={(event) => setFolderFilter(event.target.value)}
                  placeholder="Filter current folder"
                  className="w-40 bg-transparent text-sm outline-none"
                />
              </label>
              <ToolbarGroup label="Navigation">
                <ToolbarButton
                  label="Refresh"
                  icon={RefreshIcon}
                  onClick={() => {
                    void loadEntries({ refreshSizes: true });
                  }}
                  disabled={!activeTab || activeActionCount > 0}
                />
              </ToolbarGroup>
              <ToolbarSeparator />
              <ToolbarGroup label="Add">
                <ToolbarButton
                  label="Upload"
                  icon={UploadIcon}
                  onClick={() => {
                    uploadInputRef.current?.click();
                  }}
                  disabled={!activeTab || activeActionCount > 0}
                />
                <ToolbarButton
                  label="New Folder"
                  icon={FolderPlusIcon}
                  onClick={() => setShowCreateFolderPrompt(true)}
                  disabled={!activeTab || activeActionCount > 0}
                />
                <ToolbarButton
                  label="New File"
                  icon={FilePlusIcon}
                  onClick={() => setShowCreateFilePrompt(true)}
                  disabled={!activeTab || activeActionCount > 0}
                />
                <ToolbarButton
                  label="Pin Current Folder"
                  icon={PinIcon}
                  onClick={() => setShowPinFolderPrompt(true)}
                  disabled={activeActionCount > 0}
                />
              </ToolbarGroup>
              <ToolbarSeparator />
              <ToolbarGroup label="Selected item">
                <ToolbarButton
                  label="Rename Selected"
                  icon={PencilIcon}
                  onClick={() => {
                    const target = selectedEntries[0];
                    if (target) {
                      setRenameTarget(target);
                    }
                  }}
                  disabled={selectedEntries.length !== 1 || activeActionCount > 0}
                />
                <ToolbarButton
                  label="Download Selected"
                  icon={DownloadIcon}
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
                />
                <ToolbarButton
                  label="Extract Selected"
                  icon={ArchiveIcon}
                  onClick={() => {
                    if (!selectedArchive) {
                      return;
                    }
                    setExtractArchiveRequest({
                      storageId: selectedArchive.storageId,
                      archivePath: selectedArchive.path
                    });
                  }}
                  disabled={!selectedArchive || activeActionCount > 0}
                />
                <ToolbarButton
                  label="Compress Selected"
                  icon={ZipIcon}
                  count={selectedEntries.length}
                  onClick={() => {
                    if (!activeTab || selectedEntries.length === 0) {
                      return;
                    }
                    void executeAction(async () => {
                      await compressEntries(
                        activeTab.storageId,
                        selectedEntries.map((entry) => entry.path)
                      );
                      await loadEntries();
                      setTasksOpen(true);
                    }, {
                      successMessage: `Compressing ${selectedEntries.length} item(s)`,
                      errorMessage: "Failed to compress selection"
                    });
                  }}
                  disabled={selectedEntries.length === 0 || activeActionCount > 0}
                />
                <ToolbarButton
                  label="Validate Sizes"
                  icon={ValidateIcon}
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
                />
              </ToolbarGroup>
              <ToolbarSeparator />
              <ToolbarGroup label="Selection">
                <ToolbarButton
                  label="Select All"
                  icon={SquareCheckIcon}
                  count={visibleEntries.length}
                  onClick={() => {
                    if (!activeTab) return;
                    setTabs((current) =>
                      current.map((tab) =>
                        tab.id === activeTab.id ? { ...tab, selectedPaths: visibleEntries.map((entry) => entry.path) } : tab
                      )
                    );
                  }}
                  disabled={activeActionCount > 0 || !activeTab || visibleEntries.length === 0}
                />
                <ToolbarButton
                  label="Clear Selection"
                  icon={ClearSelectionIcon}
                  onClick={() => {
                    if (!activeTab) return;
                    setTabs((current) =>
                      current.map((tab) => (tab.id === activeTab.id ? { ...tab, selectedPaths: [] } : tab))
                    );
                  }}
                  disabled={activeActionCount > 0 || !activeTab || selectedEntries.length === 0}
                />
              </ToolbarGroup>
              <ToolbarSeparator />
              <ToolbarGroup label="Bulk actions">
                <ToolbarButton
                  label="Bulk Copy"
                  icon={CopyIcon}
                  count={selectedEntries.length}
                  onClick={() =>
                    setBulkTransferRequest({
                      mode: "copy"
                    })
                  }
                  disabled={activeActionCount > 0 || selectedEntries.length === 0 || !activeTab}
                />
                <ToolbarButton
                  label="Bulk Move"
                  icon={MoveIcon}
                  count={selectedEntries.length}
                  onClick={() =>
                    setBulkTransferRequest({
                      mode: "move"
                    })
                  }
                  disabled={activeActionCount > 0 || selectedEntries.length === 0 || !activeTab}
                />
                <ToolbarButton
                  label="Bulk Pin"
                  icon={PinIcon}
                  count={selectedFolders.length}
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
                />
                <ToolbarButton
                  label="Bulk Delete"
                  icon={TrashIcon}
                  tone="danger"
                  count={selectedEntries.length}
                  onClick={() => setBulkDeleteTargets(selectedEntries)}
                  disabled={activeActionCount > 0 || selectedEntries.length === 0}
                />
              </ToolbarGroup>
              <ToolbarSeparator />
              <ViewMenu
                mode={activeViewMode}
                iconSize={activeIconSize}
                sortKey={sortKey}
                sortDir={sortDir}
                groupBy={groupBy}
                hiddenColumns={hiddenColumns}
                onModeChange={onViewModeChange}
                onIconSizeChange={onIconSizeChange}
                onSortChange={onSortChange}
                onGroupByChange={onGroupByChange}
                onToggleColumn={onToggleColumn}
                onApplyTemplate={onApplyTemplate}
              />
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
            entries={visibleEntries}
            groups={groupedEntries}
            groupBy={groupBy}
            collapsedGroups={collapsedGroups}
            onToggleGroup={onToggleGroup}
            onSelectGroup={onSelectGroup}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortHeader={onSortHeader}
            hiddenColumns={hiddenColumns}
            storageName={storageName}
            loading={loadingEntries}
            error={entriesError}
            selectedPaths={selectedPaths}
            activeActionsCount={activeActionCount}
            actionsBusy={activeActionCount > 0}
            unavailableSizeKeys={unavailableSizes}
            onRetry={() => {
              void loadEntries();
            }}
            onNavigateUp={
              activeTab && normalizePath(activeTab.currentPath) !== "/"
                ? () => navigate(activeTab.storageId, parentPath(activeTab.currentPath))
                : null
            }
            openMode={openMode}
            viewMode={activeViewMode}
            iconSize={activeIconSize}
            onIconSizeChange={onIconSizeChange}
            onOpen={onOpenEntry}
            onSetSelection={(paths) => {
              if (!activeTab) return;
              setTabs((current) =>
                current.map((tab) => (tab.id === activeTab.id ? { ...tab, selectedPaths: paths } : tab))
              );
            }}
            onClearSelection={() => {
              if (!activeTab) return;
              setTabs((current) =>
                current.map((tab) => (tab.id === activeTab.id ? { ...tab, selectedPaths: [] } : tab))
              );
            }}
            onSelect={(entry, mode) => {
              if (!activeTab) return;
              if (mode !== "range") {
                selectionAnchorRef.current = entry.path;
              }
              const visiblePaths = visibleEntries.map((item) => item.path);
              const anchor = selectionAnchorRef.current;
              setTabs((current) =>
                current.map((tab) =>
                  tab.id === activeTab.id
                    ? {
                        ...tab,
                        selectedPaths: applySelection(tab.selectedPaths, visiblePaths, entry.path, mode, anchor)
                      }
                    : tab
                )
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
            onRename={(entry) => setRenameTarget(entry)}
            onCopy={onCopyEntry}
            onCut={onCutEntry}
            cutPath={
              clipboard?.mode === "cut" && clipboard.entry.storageId === activeTab?.storageId
                ? clipboard.entry.path
                : null
            }
            onPaste={activeTab && clipboard ? requestPaste : null}
            onBackup={onBackupEntry}
            onExtract={(entry, mode) => {
              if (mode === "to") {
                setExtractArchiveRequest({
                  storageId: entry.storageId,
                  archivePath: entry.path
                });
                return;
              }
              void executeAction(async () => {
                await extractArchive(entry.storageId, entry.path, parentPath(entry.path));
                await loadEntries();
                setTasksOpen(true);
              }, {
                successMessage: `Extracting ${entry.name}`,
                errorMessage: `Failed to extract ${entry.name}`
              });
            }}
            onCompress={(entry, mode) => {
              if (mode === "to") {
                setCompressRequest({ storageId: entry.storageId, paths: [entry.path] });
                return;
              }
              void executeAction(async () => {
                await compressEntries(entry.storageId, [entry.path]);
                await loadEntries();
                setTasksOpen(true);
              }, {
                successMessage: `Compressing ${entry.name}`,
                errorMessage: `Failed to compress ${entry.name}`
              });
            }}
            onCreateFolder={activeTab ? () => setShowCreateFolderPrompt(true) : null}
            onCreateFile={activeTab ? () => setShowCreateFilePrompt(true) : null}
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

      <PromptDialog
        open={Boolean(renameTarget)}
        title="Rename item"
        label="New name"
        placeholder="e.g. notes.txt"
        initialValue={renameTarget?.name ?? ""}
        confirmLabel="Rename"
        onClose={() => setRenameTarget(null)}
        onConfirm={async (newName) => {
          if (!renameTarget) {
            setRenameTarget(null);
            return;
          }
          if (newName === "." || newName === "..") {
            throw new Error("Name cannot be . or ..");
          }
          if (/[/\\]/.test(newName)) {
            throw new Error("Name cannot include / or \\");
          }
          if (newName === renameTarget.name) {
            throw new Error("New name is the same as the current name");
          }
          await executeAction(async () => {
            await renameEntry(renameTarget.storageId, renameTarget.path, newName);
          }, {
            successMessage: `Renamed ${renameTarget.name} to ${newName}`,
            errorMessage: `Failed to rename ${renameTarget.name}`,
            rethrow: true
          });
          setRenameTarget(null);
          await loadEntries();
        }}
      />

      <PasteConflictDialog
        open={Boolean(pasteConflict)}
        name={pasteConflict?.entry.name ?? ""}
        keepBothLabel={
          pasteConflict
            ? `Keep both — ${pasteConflict.mode === "cut" ? "move" : "paste"} as "${uniqueCopyName(pasteConflict.entry.name, new Set(entries.map((item) => item.name)))}"`
            : "Keep both"
        }
        onOverwrite={() => {
          if (!pasteConflict) return;
          const { entry, destinationPath, mode } = pasteConflict;
          setPasteConflict(null);
          void runPaste(entry, destinationPath, true, mode);
        }}
        onIgnore={() => setPasteConflict(null)}
        onKeepBoth={() => {
          if (!pasteConflict) return;
          const suggested = uniqueCopyName(pasteConflict.entry.name, new Set(entries.map((item) => item.name)));
          const { entry, mode } = pasteConflict;
          setPasteConflict(null);
          void runPaste(entry, joinPath(activeTab?.currentPath ?? "/", suggested), false, mode);
        }}
        onClose={() => setPasteConflict(null)}
      />

      <FileViewerModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
        onSaved={() => void loadEntries()}
        onlyOfficeEnabled={onlyOfficeEnabled}
      />

      <BaseModal title="Settings" open={settingsOpen} onClose={() => setSettingsOpen(false)}>
        <fieldset className="mt-6">
          <legend className="mb-2 font-semibold">Open items with</legend>
          <label className="flex items-center gap-2 py-1">
            <input
              type="radio"
              name="open-mode"
              value="double-click"
              checked={openMode === "double-click"}
              onChange={() => {
                setOpenMode("double-click");
                writeOpenMode("double-click");
              }}
            />
            Double-click (a single click selects)
          </label>
          <label className="flex items-center gap-2 py-1">
            <input
              type="radio"
              name="open-mode"
              value="single-click"
              checked={openMode === "single-click"}
              onChange={() => {
                setOpenMode("single-click");
                writeOpenMode("single-click");
              }}
            />
            Single-click on the name (Ctrl or Shift click selects)
          </label>
        </fieldset>
      </BaseModal>

      <TasksZone
        open={tasksOpen}
        tasks={tasks}
        storages={storages}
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
        onDelete={async (taskId) => {
          await executeAction(async () => {
            await deleteTask(taskId);
            setTasks((current) => current.filter((task) => task.id !== taskId));
          }, {
            successMessage: "Task deleted",
            errorMessage: "Failed to delete task"
          });
        }}
        onClearCompleted={async () => {
          await executeAction(async () => {
            await apiSend("/api/tasks/completed", "DELETE");
            setTasks((current) => current.filter((task) => task.status !== "completed" && task.status !== "cancelled"));
            pushToast("Completed and cancelled tasks cleared", "info");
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
        open={showCreateFilePrompt}
        title="Create file"
        label="File name"
        placeholder="e.g. notes.txt"
        confirmLabel="Create"
        onClose={() => setShowCreateFilePrompt(false)}
        onConfirm={async (fileName) => {
          if (!activeTab) {
            setShowCreateFilePrompt(false);
            return;
          }
          if (fileName === "." || fileName === "..") {
            throw new Error("File name cannot be . or ..");
          }
          if (/[/\\]/.test(fileName)) {
            throw new Error("File name cannot include / or \\");
          }
          const target = `${activeTab.currentPath.replace(/\/$/, "")}/${fileName}`;
          await executeAction(async () => {
            await createFile(activeTab.storageId, target);
          }, {
            successMessage: `File ${fileName} created`,
            errorMessage: `Failed to create file ${fileName}`,
            rethrow: true
          });
          setShowCreateFilePrompt(false);
          // The parent folder's cached size changed, so rescan sizes as well.
          await loadEntries({ refreshSizes: true });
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

      <FolderPickerDialog
        open={Boolean(extractArchiveRequest)}
        title="Extract archive to..."
        confirmLabel="Extract"
        storages={storages.filter((storage) => storage.id === extractArchiveRequest?.storageId)}
        initialStorageId={extractArchiveRequest?.storageId ?? ""}
        initialPath={
          extractArchiveRequest
            ? parentPath(extractArchiveRequest.archivePath)
            : activeTab?.currentPath ?? "/"
        }
        onClose={() => setExtractArchiveRequest(null)}
        onConfirm={async (_storageId, destinationPath) => {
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

      <FolderPickerDialog
        open={Boolean(compressRequest)}
        title="Compress to..."
        confirmLabel="Compress"
        storages={storages.filter((storage) => storage.id === compressRequest?.storageId)}
        initialStorageId={compressRequest?.storageId ?? ""}
        initialPath={
          compressRequest
            ? parentPath(compressRequest.paths[0] ?? "/")
            : activeTab?.currentPath ?? "/"
        }
        nameLabel="Archive name"
        initialName={
          compressRequest && compressRequest.paths.length === 1
            ? (compressRequest.paths[0] ?? "").replace(/\/+$/, "").split("/").pop() ?? ""
            : ""
        }
        onClose={() => setCompressRequest(null)}
        onConfirm={async (_storageId, destinationPath, name) => {
          if (!compressRequest) {
            return;
          }
          await executeAction(async () => {
            await compressEntries(compressRequest.storageId, compressRequest.paths, name, destinationPath);
            await loadEntries();
            setTasksOpen(true);
          }, {
            successMessage: "Compression queued",
            errorMessage: "Failed to compress",
            rethrow: true
          });
          setCompressRequest(null);
        }}
      />

      <FolderPickerDialog
        open={Boolean(bulkTransferRequest)}
        title={bulkTransferRequest?.mode === "move" ? "Bulk Move Selected Items" : "Bulk Copy Selected Items"}
        confirmLabel={bulkTransferRequest?.mode === "move" ? "Queue Move" : "Queue Copy"}
        storages={storages.filter((storage) => !storage.disabled)}
        initialStorageId={activeTab?.storageId ?? storages[0]?.id ?? ""}
        initialPath={activeTab?.currentPath ?? "/"}
        description={`Selected items: ${selectedEntries.length}`}
        onClose={() => setBulkTransferRequest(null)}
        onConfirm={async (destinationStorageId, destinationPath) => {
          if (!bulkTransferRequest || !activeTab || selectedEntries.length === 0) {
            setBulkTransferRequest(null);
            return;
          }

          const mode = bulkTransferRequest.mode;
          const normalizedDestination = destinationPath.trim() || "/";
          const targets = [...selectedEntries];

          for (const entry of targets) {
            const target = joinPath(normalizedDestination, entry.name);
            if (destinationStorageId === activeTab.storageId) {
              if (target === entry.path) {
                throw new Error(`Destination for ${entry.name} matches source path`);
              }
              // A folder cannot be copied or moved into itself or one of its subfolders.
              if (entry.type === "folder") {
                const entryRoot = entry.path.replace(/\/+$/, "");
                const destDir = normalizedDestination.replace(/\/+$/, "") || "/";
                if (destDir === entryRoot || destDir.startsWith(`${entryRoot}/`)) {
                  throw new Error(`Cannot ${mode} folder ${entry.name} into itself`);
                }
              }
            }
          }

          await executeAction(async () => {
            // One backend task for the whole selection, so progress and cancellation in the
            // Tasks Zone cover every item, including cross-storage transfers.
            await bulkTransferEntries(
              mode,
              targets.map((entry) => ({ sourceStorageId: activeTab.storageId, sourcePath: entry.path })),
              destinationStorageId,
              normalizedDestination
            );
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
