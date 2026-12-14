import type { SearchResult, StorageConfig } from "@mfm/shared";
import { formatBytes } from "../../lib/format";
import { CloseIcon, FileIcon, FolderIcon, SearchIcon, TaskIcon } from "../icons/AppIcons";
import { AccentContour } from "../ui/AccentContour";

interface TopBarProps {
  query: string;
  setQuery: (value: string) => void;
  searchScope: string;
  setSearchScope: (value: string) => void;
  storages: StorageConfig[];
  results: SearchResult[];
  onResultClick: (result: SearchResult) => void;
  tasksCount: number;
  onToggleTasks: () => void;
}

export const TopBar = ({
  query,
  setQuery,
  searchScope,
  setSearchScope,
  storages,
  results,
  onResultClick,
  tasksCount,
  onToggleTasks
}: TopBarProps): JSX.Element => (
  <header className="relative border-b border-border py-1">
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-0 w-full md:min-w-[280px] md:flex-1">
        <SearchIcon className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-muted" />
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
          className="w-full rounded-none border-0 border-b border-border bg-transparent py-1 pl-7 pr-7 text-text placeholder:text-muted"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Close search"
            title="Close search"
            className="btn btn-icon btn-sm absolute right-1 top-1/2 -translate-y-1/2"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      <select
        value={searchScope}
        onChange={(event) => setSearchScope(event.target.value)}
        className="w-full rounded-none border-0 border-b border-border bg-transparent py-1 pr-6 text-sm text-text sm:w-auto"
      >
        <option value="all">All Storages</option>
        {storages.map((storage) => (
          <option value={storage.id} key={storage.id}>
            {storage.name}
          </option>
        ))}
      </select>
      <button className="btn btn-icon relative" onClick={onToggleTasks} aria-label="Toggle tasks">
        <TaskIcon className="h-5 w-5" />
        {tasksCount > 0 ? (
          <span className="absolute -right-2 -top-2 rounded-full bg-danger px-2 py-0.5 text-xs text-primary-contrast">
            {tasksCount}
          </span>
        ) : null}
      </button>
    </div>

    {query && results.length > 0 ? (
      <div className="ui-panel ui-border absolute left-3 right-3 top-20 z-20 max-h-80 overflow-auto rounded-2xl border shadow-pop md:top-16">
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
      </div>
    ) : null}
  </header>
);
