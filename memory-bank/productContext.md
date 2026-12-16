# Product Context — MFileManager

## Problem Being Solved
Files live scattered across local disks, S3 buckets, WebDAV/FTP/SFTP servers, SMB shares,
and cloud services (Filen, Koofr, Google Drive, OneDrive). Each has its own client and none
gives a unified view. MFileManager solves this: one authenticated web app where every
backend is a "storage" with the same browsing and file-operation experience.

## Intended Users
- **Self-hoster / admin** (primary): runs the Docker container, configures storages and the
  agent on remote machines, edits documents via OnlyOffice.
- Single-user model: one admin account (bootstrap from `ADMIN_USERNAME`/`ADMIN_PASSWORD`
  env vars, stored bcrypt-hashed in SQLite), cookie sessions (`mfm_session`, TTL 7d).

## User Experience Model
- **Multi-tab workspace**: each tab holds storage/path/selection state; tabs support quick
  create, duplicate, pin, close.
- **Sidebar**: storage list with usage bars and pinned folders; removable drives appear via
  agent mount discovery.
- **Explorer table**: columns, context menu, multi-select, bulk transfer, search bar
  (latest work).
- **Modals/popup system**: unified through `BaseModal`, `ConfirmPopup`, `ConfirmDialog`,
  `PromptDialog`, `ContextMenu`, `ToastStack` — new dialogs should build on these.
- **Viewer/editor**: `FileViewerModal` handles media (pdf.js, video), documents (mammoth,
  read-excel-file, structured formats), text editing (`text-editor.ts`), and Office files
  via `OnlyOfficeViewer` (signed URLs bypass session auth for the Document Server).
- **Tasks zone**: long operations (compress/extract/upload/bulk transfer) show live
  percentage/bytes/items from `/api/tasks/stream` (SSE); cancel/retry supported.

## How Users Reach Value
1. Deploy container → login with admin credentials.
2. Add storages via `AddStorageWizard` (driver fields validated by `/api/storages/test`).
3. Optionally install `fm-agent` on other hosts (token ≥ 32 chars) — mounted drives and
   configured roots show up as an "agent" storage automatically.
4. Browse, transfer between tabs, compress/extract, edit documents in place.

## UX Constraints Worth Preserving
- Offline-first assets: icons are local SVG components (`AppIcons.tsx`), theme uses CSS
  tokens (`theme/tokens.css`); lint enforces token usage — never hardcode colors.
- All API responses are `{ ok, data|error }`; the frontend's `lib/api.ts` unwraps them.
