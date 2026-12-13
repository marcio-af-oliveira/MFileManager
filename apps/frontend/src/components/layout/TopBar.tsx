import type { SearchResult, StorageConfig } from "@mfm/shared";
import { accentClassMap } from "../../lib/accent";
import { formatBytes } from "../../lib/format";
import { FileIcon, FolderIcon, SearchIcon, TaskIcon } from "../icons/AppIcons";

interface TopBarProps {
  query: string;
  setQuery: (value: string) => void;
  searchScope: string;
  setSearchScope: (value: string) => void;
  searchType: "all" | "files" | "folders";
  setSearchType: (value: "all" | "files" | "folders") => void;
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
  searchType,
  setSearchType,
  storages,
  results,
  onResultClick,
  tasksCount,
  onToggleTasks
}: TopBarProps): JSX.Element => (
  <header className="relative border-b border-[#e2c8a6] bg-[#f9efdf] p-3">
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[280px] flex-1">
        <SearchIcon className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-muted" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search across storages"
          className="w-full rounded-xl border border-[#d8bc99] bg-[#fff9f0] py-2 pl-8 pr-2"
        />
      </div>
      <select
        value={searchScope}
        onChange={(event) => setSearchScope(event.target.value)}
        className="rounded-xl border border-[#d8bc99] bg-[#fff9f0] px-2 py-2"
      >
        <option value="all">All Storages</option>
        {storages.map((storage) => (
          <option value={storage.id} key={storage.id}>
            {storage.name}
          </option>
        ))}
      </select>
      <div className="flex rounded-xl border border-[#d8bc99] bg-[#fff9f0] p-0.5 text-sm">
        {(["all", "files", "folders"] as const).map((value) => (
          <button
            key={value}
            onClick={() => setSearchType(value)}
            className={value === searchType ? "rounded-lg bg-[#d7ebff] px-2 py-1" : "px-2 py-1"}
          >
            {value}
          </button>
        ))}
      </div>
      <button className="relative rounded-xl border border-[#d8bc99] p-2" onClick={onToggleTasks}>
        <TaskIcon className="h-5 w-5" />
        {tasksCount > 0 ? (
          <span className="absolute -right-2 -top-2 rounded-full bg-rose-500 px-2 py-0.5 text-xs text-white">
            {tasksCount}
          </span>
        ) : null}
      </button>
    </div>

    {query && results.length > 0 ? (
      <div className="absolute left-3 right-3 top-16 z-20 max-h-80 overflow-auto rounded-2xl border border-[#dac5a8] bg-panel shadow-pop">
        {results.map((result) => (
          <button
            key={`${result.storageId}:${result.entry.path}`}
            className="flex w-full items-center gap-2 border-b border-[#ecdfcd] px-3 py-2 text-left last:border-none hover:bg-[#f5ebdd]"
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
            <span className={`rounded px-2 py-1 text-xs text-white ${accentClassMap[result.accentColor]}`}>
              {result.storageName}
            </span>
            <span className="text-xs text-muted">{formatBytes(result.entry.sizeBytes)}</span>
          </button>
        ))}
      </div>
    ) : null}
  </header>
);
