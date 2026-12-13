import clsx from "clsx";
import type { StorageConfig, TabState } from "@mfm/shared";
import { resolveAccentColor } from "../../lib/accent";
import { CloseIcon, PlusIcon } from "../icons/AppIcons";

interface TabBarProps {
  tabs: TabState[];
  activeTabId: string;
  storages: StorageConfig[];
  onActivate: (tabId: string) => void;
  onCreate: () => void;
  onClose: (tabId: string) => void;
  onDuplicate: (tabId: string) => void;
  onTogglePin: (tabId: string) => void;
}

export const TabBar = ({
  tabs,
  activeTabId,
  storages,
  onActivate,
  onCreate,
  onClose,
  onDuplicate,
  onTogglePin
}: TabBarProps): JSX.Element => {
  const storageById = new Map(storages.map((s) => [s.id, s]));

  return (
    <div className="ui-panel ui-border flex items-center gap-2 overflow-auto border-b p-2">
      {tabs.map((tab) => {
        const storage = storageById.get(tab.storageId);
        const accent = storage ? resolveAccentColor(storage.accentColor) : "#94a3b8";
        return (
          <div
            key={tab.id}
            className={clsx(
              "group shrink-0 flex items-center gap-2 rounded-xl border px-3 py-2 text-sm transition",
              activeTabId === tab.id
                ? "ui-border ui-panel shadow"
                : "border-transparent bg-black/5 hover:border-[var(--border-main)]"
            )}
          >
            <button onClick={() => onActivate(tab.id)} className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: accent }} />
              <span className="max-w-28 truncate md:max-w-40">{tab.title ?? tab.currentPath}</span>
            </button>
            <button className="text-xs text-muted" onClick={() => onTogglePin(tab.id)}>
              {tab.pinned ? "Unpin" : "Pin"}
            </button>
            <button className="text-xs text-muted" onClick={() => onDuplicate(tab.id)}>
              Duplicate
            </button>
            <button onClick={() => onClose(tab.id)}>
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        );
      })}
      <button className="ui-border shrink-0 rounded-xl border border-dashed p-2" onClick={onCreate} title="New tab">
        <PlusIcon className="h-5 w-5" />
      </button>
    </div>
  );
};
