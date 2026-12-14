import type { SearchResult, StorageConfig } from "@mfm/shared";
import { formatBytes } from "../../lib/format";
import { CloseIcon, FileIcon, FolderIcon, SearchIcon, TaskIcon } from "../icons/AppIcons";
import { AccentContour } from "../ui/AccentContour";

interface TopBarProps {
  query: string;
  setQuery: (value: string) => void;
  searchScope: string;
  setSearchScope: (value: string) => void;
  // Kind ("all" | "files" | "folders") and comma-separated extension filter ("pdf, docx").
  searchKind: string;
  setSearchKind: (value: string) => void;
  searchExt: string;
  setSearchExt: (value: string) => void;
  storages: StorageConfig[];
  results: SearchResult[];
  searching: boolean;
  onResultClick: (result: SearchResult) => void;
  tasksCount: number;
  onToggleTasks: () => void;
}

export const TopBar = ({
  query,
  setQuery,
  searchScope,
  setSearchScope,
  searchKind,
  setSearchKind,
  searchExt,
  setSearchExt,
  storages,
  results,
  searching,
  onResultClick,
  tasksCount,
  onToggleTasks
}: TopBarProps): JSX.Element => (
  <header className="ui-panel ui-border relative z-20 border-b shadow-pop">
    <div className="flex items-center gap-2 px-2 py-1.5">
      <img src="/logo.svg" alt="" aria-hidden="true" className="h-7 w-7 shrink-0" />
      <span className="font-display hidden shrink-0 text-sm font-semibold sm:block">MFileManager</span>
      <div className="relative mx-auto w-full min-w-0 max-w-xl">
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              event.preventDefault();
              setQuery("");
            }
          }}
          placeholder="Search across storages"
          aria-label="Search across storages"
          className="ui-border ui-fill w-full rounded-full border py-1.5 pl-9 pr-8 text-sm text-text placeholder:text-muted"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Close search"
            title="Close search"
            className="btn btn-icon btn-sm absolute right-1 top-1/2 h-7 w-7 min-w-0 -translate-y-1/2"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      <select
        value={searchScope}
        onChange={(event) => setSearchScope(event.target.value)}
        aria-label="Search scope"
        className="ui-border shrink-0 rounded-full border bg-transparent py-1.5 pl-3 pr-6 text-sm text-text"
      >
        <option value="all">All Storages</option>
        {storages.map((storage) => (
          <option value={storage.id} key={storage.id}>
            {storage.name}
          </option>
        ))}
      </select>
      <button className="btn btn-icon relative shrink-0" onClick={onToggleTasks} aria-label="Toggle tasks">
        <TaskIcon className="h-5 w-5" />
        {tasksCount > 0 ? (
          <span className="absolute -right-2 -top-2 rounded-full bg-danger px-2 py-0.5 text-xs text-primary-contrast">
            {tasksCount}
          </span>
        ) : null}
      </button>
    </div>

    {query ? (
      <div className="flex flex-wrap items-center gap-2 px-2 pb-1.5">
        <select
          value={searchKind}
          onChange={(event) => setSearchKind(event.target.value)}
          aria-label="Search kind"
          className="ui-border shrink-0 rounded-full border bg-transparent px-2 py-0.5 text-xs text-text"
        >
          <option value="all">Files and folders</option>
          <option value="files">Files only</option>
          <option value="folders">Folders only</option>
        </select>
        <input
          value={searchExt}
          onChange={(event) => setSearchExt(event.target.value)}
          placeholder="File types, e.g. pdf, docx"
          aria-label="Filter by file extension"
          className="ui-border ui-fill min-w-0 flex-1 basis-40 rounded-full border px-3 py-0.5 text-xs text-text placeholder:text-muted"
        />
      </div>
    ) : null}

    {query && searching && results.length === 0 ? (
      <div className="ui-panel ui-border absolute left-2 right-2 top-full z-20 mt-1 rounded-2xl border px-3 py-2 shadow-pop">
        <p className="ui-muted text-sm">Searching...</p>
      </div>
    ) : null}

    {query && results.length > 0 ? (
      <div className="ui-panel ui-border absolute left-2 right-2 top-full z-20 mt-1 max-h-80 overflow-auto rounded-2xl border shadow-pop">
        {results.map((result) => (
          <button
            key={`${result.storageId}:${result.entry.path}`}
            className="ui-row-hover ui-border flex w-full items-center gap-2 border-b px-3 py-2 text-left last:border-none"
            onClick={() => onResultClick(result)}
          >
            {result.entry.type === "folder" ? (
              <FolderIcon className="h-4 w-4" />
            ) : (
              <FileIcon className="h-4 w-4" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{result.entry.name}</span>
              <span className="block truncate text-xs text-muted">{result.entry.path}</span>
            </span>
            <AccentContour
              as="span"
              accentColor={result.accentColor}
              active
              className="rounded-lg border px-2 py-1 text-xs"
            >
              {result.storageName}
            </AccentContour>
            <span className="text-xs text-muted">{formatBytes(result.entry.sizeBytes)}</span>
          </button>
        ))}
        {searching ? <p className="ui-muted px-3 py-2 text-xs">Searching other storages...</p> : null}
      </div>
    ) : null}
  </header>
);
