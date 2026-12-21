# Active Context

*Last updated: working tree on main, ahead of commit 0c91c5f "Improvements to search bar" —
7 changes implemented and verified (see below), not yet committed*

## Current State
Core product functional. This session implemented six fixes/features plus file rename; all
backend unit tests (104) pass, lint + theme-token check + check:stubs pass. Go agent and its
tests untouched.

## Changes In This Session (uncommitted)
1. **Storage reorder fixed** (`services/storage-service.ts`): root cause — `reorderStorages`
   reassigned the array but `normalizeOrder()` sorted by the STALE `order` values, silently
   undoing the reorder. Fix: assign `storage.order = index` inside the reorder loop before
   normalizing. UI (Sidebar up/down buttons in App.tsx `onMoveStorage`) was already correct.
   Regression tests in `test/storage-service.test.ts`.
2. **Create New File** (`routes/fs.ts` `POST /api/fs/create-file` + `lib/api.ts` `createFile`
   + App.tsx "New File" toolbar button with `FilePlusIcon` + PromptDialog): creates an empty
   file via `driver.upload` (works for every provider), validates filename (no /, \, ., ..),
   invalidates parent folder-size cache; dialog refreshes listing with
   `loadEntries({ refreshSizes: true })`. Tests in `test/create-file-route.test.ts`.
3. **Cancel queued tasks** (`services/task-manager.ts`, `TasksZone.tsx`): `cancel()` now
   accepts queued/running/paused (no-op otherwise); `runCopyTask` checks the cancelled flag
   before starting so a queued-cancel never runs; `retry()` clears the stale cancelled flag
   (was re-cancelling immediately). TasksZone: Cancel shown for queued+running, Retry for
   failed+cancelled. SSE events keep counts/UI in sync. Tests in `test/task-manager.test.ts`.
4. **Empty-area context menu** (`ExplorerTable.tsx`, `ContextMenu.tsx`): right click with
   no entry under the cursor opens a menu with "New folder" / "New file" (same dialogs as
   the toolbar). `MenuOverlay` extracted from ContextMenu for reuse. Frontend-only, manual UI check.
5. **No create menu without a storage** (`ExplorerTable.tsx`, `App.tsx`): `onCreateFolder`
   / `onCreateFile` props are `(() => void) | null` (App passes `null` when `!activeTab`),
   so the empty-area right-click menu never opens (no `preventDefault`, no overlay) when no
   storage/tab is selected; toolbar "New Folder" now also needs `activeTab`, like "New File".
6. **Per-task delete + Clear Completed includes cancelled** (`task-manager.ts`, `routes/tasks.ts`,
   `TasksZone.tsx`, `api.ts`): new `TaskManager.remove()` + `DELETE /api/tasks/:taskId`
   (404 when unknown); TasksZone shows a Delete (trash) button on completed/cancelled
   tasks; "Clear Completed" now removes completed AND cancelled (static route
   `/api/tasks/completed` still wins over the parametric one). SSE "removed" events update
   the UI. Tests in `task-manager.test.ts` + new `task-routes.test.ts`.
7. **Rename** (`routes/fs.ts` `POST /api/fs/rename` + `lib/api.ts` `renameEntry` + App.tsx
   toolbar "Rename Selected" with `PencilIcon` + ExplorerTable context menu "Rename" +
   PromptDialog): validates newName (no /, \, ., .., same name), one parent listing checks
   source existence (404) and destination collision (409), same name is a no-op, renames via
   `driver.move` in-place, invalidates parent folder-size cache. Works for every driver.
   Tests in `test/rename-route.test.ts` (7 cases).

## Immediate Next Steps
1. Commit this session's changes.
2. Manual UI verification (no component test suite): drag/up-down reorder persistence across
   reload, New File dialog in browser, cancel-queued in Tasks Zone, empty-area right-click
   menu (New folder / New file) in the explorer — and that it stays hidden without a storage,
   Rename via context menu and toolbar (pre-filled dialog, 409 on collision toast).
3. Carried over: search bar flow verification (0c91c5f); agent build end-to-end (7f9c62d);
   Drive data display (1da2300) against live Google Drive.

## Watch-outs
- Theme tokens are lint-enforced — new UI must use `theme/tokens.css` variables.
- Signed-content auth bypass is intentional; don't "fix" it without replacing the mechanism.
