# Progress — MFileManager

## What Works (implemented and committed)
- **Backend API**: auth (login/logout/me, bcrypt, sessions in SQLite), storage CRUD +
  reorder + pins + test + diagnostics, full `/api/fs/*` file ops, search, tasks with SSE,
  integrations (OnlyOffice config, signed-content), `/health`.
- **Storage drivers (10)**: local, agent, s3, webdav, ftp, sftp, smb, filen, koofr,
  gdrive, onedrive — all behind `StorageDriver`; archive-capable drivers run
  compress/extract remotely as pollable jobs.
- **Frontend**: multi-tab workspace, sidebar with usage bars and pins, explorer table with
  context menu and multi-select, add/edit storage wizards, folder picker, bulk transfer,
  toasts/confirms, file viewer (pdf.js, video, mammoth docs, excel, structured formats,
  text editor), OnlyOffice viewer, tasks zone with live progress.
- **Go agent**: serve/doctor/drives/version subcommands, token auth (sha256 + subtle
  compare), virtual-path fs ops, mount discovery (Linux statfs, portable fallbacks),
  async archive jobs with byte progress. Go tests exist for server, drives, archive,
  mountinfo.
- **Deployment**: Dockerfile (+optional OnlyOffice bundle), docker-compose with healthcheck,
  release workflow publishing ghcr.io image.
- **Guards**: `check-stubs.mjs`, `check-theme-tokens.mjs`, backend unit + integration tests.

## In Progress / Recently Touched
- Bulk copy/move as ONE backend task (`POST /api/fs/bulk` + `services/bulk-transfer.ts`):
  same-server and cross-server via StorageDriver, aggregate Tasks Zone progress, cancel
  queued/running, conflict skipping with per-item error log, moves delete sources only after
  verified destination writes, folder-size caches invalidated on both sides. Frontend bulk
  confirm sends one request; picker offers enabled storages only; TasksZone shows current
  file + ETA. Tests in `test/bulk-transfer.test.ts` (10 cases). Integration suite not run:
  Docker unavailable in this environment.
- `.clineignore` added for token optimization.
- Local same-storage move into a not-yet-existing destination folder FIXED (driver now creates
  the parent dir); covered by the new `file-tasks-e2e.test.ts` regression case.
- Manual destination path inputs replaced by the browse-only multi-storage
  `FolderPickerDialog` (bulk copy/move + compress/extract); `BulkTransferDialog` deleted;
  bulk flow gained a folder-into-itself guard.
- Full file-task E2E validation suite added (`test/file-tasks-e2e.test.ts`, 17 cases).
- Storage reorder bug FIXED: `reorderStorages` was undone by `normalizeOrder()` sorting on
  stale order values; regression-tested in `test/storage-service.test.ts`.
- Create New File added: `POST /api/fs/create-file` (empty-file upload via any driver) +
  toolbar button/prompt; tests in `test/create-file-route.test.ts`.
- Rename added: `POST /api/fs/rename` (validate, 404/409 checks via parent listing, in-place
  `driver.move`) + right-click "Rename" and toolbar "Rename Selected" (PencilIcon) +
  PromptDialog; tests in `test/rename-route.test.ts`. Frontend needs manual UI verification.
- Copy/Paste added: right-click Copy (in-memory clipboard) + Paste on empty area with
  Windows-style conflict dialog (Overwrite / Ignore / "name (1)"); reuses `/api/fs/copy`.
  Frontend-only — manual UI verification.
- File Backup added: `POST /api/fs/backup` (duplicate file as `<name>.bak`, replaces old
  backup) + right-click "Backup" on files; tests in `test/backup-route.test.ts`. Frontend
  action needs manual UI verification.
- Queued-task cancel added: task manager start-guard + retry flag fix + TasksZone buttons;
  tests in `test/task-manager.test.ts`.
- Cross-server copy/paste FIXED: `/api/fs/copy|move` used to require local drivers on both
  sides for cross-storage transfers; now a generic backend relay (`copyBetweenStorages` in
  `services/cross-storage-transfer.ts`) moves files/folders between any two drivers with task
  progress + cancel support; move no longer deletes the source when cancelled. Paste guards in
  App.tsx are storage-scoped. Tests in `test/cross-storage-copy.test.ts`.
- Sidebar tab behavior: sidebar clicks (server name, Root/System/mount rows, pins) now
  focus an existing tab at that exact (storage, path) or open a new one — they no longer
  hijack the active tab; `openOrFocusTab` in App.tsx, Sidebar props merged into `onOpen`.
  Frontend-only — manual UI verification.
- Cut added: right-click "Cut" dims the row and Paste runs `/api/fs/move` (cross-server
  capable); clipboard state is now `{ entry, mode: copy|cut }`. Move was already covered
  cross-server by the toolbar bulk-move dialog; Copy unchanged. Frontend-only — manual UI
  verification.
- Search bar improvements (0c91c5f) — needs UI verification pass.
- Explorer: the empty-area right-click create menu is suppressed when no storage/tab is
  selected (`onCreateFolder` / `onCreateFile` are `null` then); "New Folder" toolbar button
  now also requires `activeTab`. Frontend-only — manual UI verification.
- Agent build stability (7f9c62d) — verify end-to-end.

## Known Gaps / TODO
- No automated frontend component tests (only typecheck, theme-token lint, and
  `theme-contrast.test.ts` in the backend suite) — frontend changes need manual UI
  verification, stated explicitly in the response.
- Google Drive data display fixed in 1da2300 — confirm against live storage.
- OnlyOffice is optional but signed-content route is always registered; harmless without it.
- Integration tests (drivers) require `MFM_INTEGRATION=1` plus `docker-compose.test.yml`
  servers; not part of default lint. See `memory-bank/testing.md` for the full inventory.

## Milestones Reached
1. Multi-driver storage layer + auth → 2. Viewer/editor + OnlyOffice →
3. Agent with automatic mount discovery → 4. UI polish (tabs, search, viewer) — current.
