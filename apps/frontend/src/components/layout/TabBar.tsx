import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import type { StorageConfig, TabState } from "@mfm/shared";
import { resolveAccentColor } from "../../lib/accent";
import { middleTruncate, tabAutoTitle, tabTitle, tabTooltip } from "../../lib/tabs";
import { AccentContour } from "../ui/AccentContour";
import { CloseIcon, PlusIcon, StorageIcon } from "../icons/AppIcons";

interface TabBarProps {
  tabs: TabState[];
  activeTabId: string;
  storages: StorageConfig[];
  onActivate: (tabId: string) => void;
  onCreate: () => void;
  onClose: (tabId: string) => void;
  onDuplicate: (tabId: string) => void;
  onTogglePin: (tabId: string) => void;
  // A null title restores the automatic title.
  onRename: (tabId: string, title: string | null) => void;
}

const MAX_TITLE_CHARS = 32;

export const TabBar = ({
  tabs,
  activeTabId,
  storages,
  onActivate,
  onCreate,
  onClose,
  onDuplicate,
  onTogglePin,
  onRename
}: TabBarProps): JSX.Element => {
  const storageById = new Map(storages.map((s) => [s.id, s]));
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [menu, setMenu] = useState<{ tabId: string; x: number; y: number } | null>(null);
  // Set when a rename ends, so the blur that follows Enter or Escape does not commit again.
  const renameEnded = useRef(true);

  useEffect(() => {
    if (!menu) {
      return;
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setMenu(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menu]);

  const menuTab = menu ? tabs.find((tab) => tab.id === menu.tabId) : undefined;
  const menuStorage = menuTab ? storageById.get(menuTab.storageId) : undefined;

  const scrollTabs = (delta: number): void => {
    scrollRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  const beginRename = (tab: TabState, storage: StorageConfig | undefined): void => {
    renameEnded.current = false;
    setEditingId(tab.id);
    setDraft(tabTitle(tab, storage));
  };

  const commitRename = (tab: TabState, storage: StorageConfig | undefined): void => {
    if (renameEnded.current) {
      return;
    }
    renameEnded.current = true;
    const next = draft.trim();
    setEditingId(null);
    // Typing the automatic title back keeps the title automatic.
    onRename(tab.id, next && next !== tabAutoTitle(tab, storage) ? next : null);
  };

  const cancelRename = (): void => {
    renameEnded.current = true;
    setEditingId(null);
  };

  return (
    <div className="ui-panel ui-border flex items-center gap-1 border-b p-2">
      <button
        className="ui-border hidden shrink-0 rounded-lg border px-2 py-1 text-sm md:block"
        onClick={() => scrollTabs(-240)}
        aria-label="Scroll tabs left"
      >
        ‹
      </button>
      <div ref={scrollRef} className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto scroll-smooth">
        {tabs.map((tab) => {
          const storage = storageById.get(tab.storageId);
          const accent = storage ? resolveAccentColor(storage.accentColor) : "var(--text-muted)";
          const title = tabTitle(tab, storage);
          const isEditing = editingId === tab.id;
          return (
            <AccentContour
              key={tab.id}
              accentColor={storage?.accentColor}
              active={activeTabId === tab.id}
              title={tabTooltip(tab, storage)}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({ tabId: tab.id, x: event.clientX, y: event.clientY });
              }}
              onKeyDown={(event) => {
                if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                  event.preventDefault();
                  const rect = event.currentTarget.getBoundingClientRect();
                  setMenu({ tabId: tab.id, x: rect.left, y: rect.bottom });
                }
              }}
              className={clsx(
                "group flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-sm transition",
                tab.pinned ? "min-w-0" : "min-w-[8rem] max-w-[14rem] shrink",
                activeTabId !== tab.id && "ui-fill"
              )}
            >
              <button
                onClick={() => onActivate(tab.id)}
                onDoubleClick={() => beginRename(tab, storage)}
                className="flex min-w-0 flex-1 items-center gap-2"
                aria-label={tab.pinned ? title : undefined}
              >
                <StorageIcon className="h-4 w-4 shrink-0" style={{ color: accent }} />
                {tab.pinned ? null : isEditing ? (
                  <input
                    autoFocus
                    className="ui-border min-w-0 flex-1 rounded border bg-transparent px-1 text-sm"
                    value={draft}
                    aria-label="Tab title"
                    onChange={(event) => setDraft(event.target.value)}
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commitRename(tab, storage);
                      if (event.key === "Escape") cancelRename();
                    }}
                    onBlur={() => commitRename(tab, storage)}
                  />
                ) : (
                  <span className="min-w-0 truncate">{middleTruncate(title, MAX_TITLE_CHARS)}</span>
                )}
              </button>
              {tab.pinned ? null : (
                <button className="btn btn-icon btn-sm" onClick={() => onClose(tab.id)} aria-label="Close tab">
                  <CloseIcon className="h-4 w-4" />
                </button>
              )}
            </AccentContour>
          );
        })}
      </div>
      <button
        className="btn btn-icon btn-sm hidden shrink-0 md:inline-flex"
        onClick={() => scrollTabs(240)}
        aria-label="Scroll tabs right"
      >
        ›
      </button>
      <div className="relative shrink-0">
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => setListOpen((open) => !open)}
          aria-expanded={listOpen}
          aria-label="List all tabs"
        >
          {tabs.length} tabs
        </button>
        {listOpen ? (
          <div className="ui-panel ui-border absolute right-0 z-30 mt-1 max-h-72 w-64 overflow-auto rounded-xl border p-1 shadow-pop">
            {tabs.map((tab) => {
              const storage = storageById.get(tab.storageId);
              return (
                <button
                  key={tab.id}
                  title={tabTooltip(tab, storage)}
                  className="ui-row-hover block w-full truncate rounded-lg px-2 py-1.5 text-left text-sm"
                  onClick={() => {
                    onActivate(tab.id);
                    setListOpen(false);
                  }}
                >
                  {tabTitle(tab, storage)}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      {menu && menuTab ? (
        <>
          <div
            className="fixed inset-0 z-40"
            role="presentation"
            onClick={() => setMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu(null);
            }}
          />
          <div
            className="ui-panel ui-border fixed z-50 min-w-44 rounded-xl border p-1 shadow-pop"
            style={{ left: menu.x, top: menu.y }}
          >
            {menuTab.pinned ? null : (
              <button
                className="ui-row-hover block w-full rounded-lg px-3 py-2 text-left text-sm"
                onClick={() => {
                  setMenu(null);
                  beginRename(menuTab, menuStorage);
                }}
              >
                Rename
              </button>
            )}
            {menuTab.title ? (
              <button
                className="ui-row-hover block w-full rounded-lg px-3 py-2 text-left text-sm"
                onClick={() => {
                  setMenu(null);
                  onRename(menuTab.id, null);
                }}
              >
                Reset to automatic title
              </button>
            ) : null}
            <button
              className="ui-row-hover block w-full rounded-lg px-3 py-2 text-left text-sm"
              onClick={() => {
                setMenu(null);
                onTogglePin(menuTab.id);
              }}
            >
              {menuTab.pinned ? "Unpin tab" : "Pin tab"}
            </button>
            <button
              className="ui-row-hover block w-full rounded-lg px-3 py-2 text-left text-sm"
              onClick={() => {
                setMenu(null);
                onDuplicate(menuTab.id);
              }}
            >
              Duplicate tab
            </button>
            <button
              className="ui-row-hover block w-full rounded-lg px-3 py-2 text-left text-sm"
              onClick={() => {
                setMenu(null);
                onClose(menuTab.id);
              }}
            >
              Close tab
            </button>
          </div>
        </>
      ) : null}
      <button className="btn btn-icon shrink-0" onClick={onCreate} title="New tab">
        <PlusIcon className="h-5 w-5" />
      </button>
    </div>
  );
};
