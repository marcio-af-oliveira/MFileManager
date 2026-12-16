# System Patterns — MFileManager

## Overall Architecture
Three-tier: React SPA → Fastify API (Node) → pluggable StorageDriver backends, plus a
Go agent tier for remote hosts. The Node backend is the only stateful component
(SQLite + JSON state). Frontend is served statically by Fastify from
`FRONTEND_DIST` (default `apps/frontend/dist`) with SPA fallback to `index.html`.

## Critical Path of a File Operation
```
UI action (App.tsx) → lib/api.ts fetch → routes/fs.ts handler
  → AppContext.storageService → driver-registry resolves provider
  → concrete StorageDriver (e.g. s3-storage-driver.ts)
  → external SDK / local fs / agent /v1/* endpoint
```
Long operations (compress/extract, bulk transfer) return a task id; progress is polled by
TaskManager and pushed to the UI over SSE (`/api/tasks/stream`).

## Core Patterns (follow these)
- **Dependency injection via AppContext** (`app-context.ts`): one instance wires
  JsonStore, DriverRegistry, DbService, StorageService, FolderSizeCache, TaskManager,
  AuthService. Route files are factories `registerXxxRoutes(app, ctx)` — never import
  services from route files directly; extend AppContext instead.
- **Driver pattern** (`drivers/storage-driver.ts`): every backend implements the
  `StorageDriver` interface (list, usage, mounts, folderSize, search, mkdir, copy, move,
  remove, upload, download). Optional capabilities:
  - `init?/getDetails?` — connection check and quota details.
  - `ArchiveCapableDriver` — `compress`/`extract` running on the storage itself as
    pollable `ArchiveJob`s (data never transits the backend); check with `asArchiveCapable`.
  - Drivers throw `DriverError` (driver-error.ts) for backend failures.
  - Adding a provider: new driver file + entry in `driver-registry.ts` + provider union in
    `@mfm/shared` (`StorageProvider`) + wizard fields in `driver-metadata.ts`.
- **Persistence split**: `state.json` (JsonStore: storages, tabs, pins, tasks) for
  human-editable state; `app.db` (better-sqlite3 via DbService) for users/sessions.
  `storages.json` is an optional declarative seed applied at boot
  (`applyStorageConfigFile`).
- **Auth middleware**: one `onRequest` hook in server.ts guards all `/api` routes except
  `/api/auth/login` and `/api/fs/signed-content` (OnlyOffice needs cookie-less signed URLs).
- **Go agent**: stdlib-only HTTP server (`internal/server`), Go 1.22+ method routing
  (`"GET /v1/fs/list"`). Bearer token min 32 chars, constant-time sha256 compare
  (`crypto/subtle`). Virtual paths resolved by `internal/fsops`; `internal/discovery`
  reads /proc mounts (build-tagged `statfs_linux.go` / `statfs_other.go`). Archive work is
  in-process jobs (`archiveJob`) with byte progress; max 100 finished jobs retained.
- **Response envelope**: `{ ok: true, data }` / `{ ok: false, error }` everywhere.
- **Frontend composition**: `App.tsx` orchestrates; components in 5 groups (layout,
  explorer, viewer, ui, icons); hooks in `hooks/`, pure logic in `lib/`. Modals always
  through the unified popup system; styling through theme tokens only (enforced by
  `scripts/check-theme-tokens.mjs`).

## Error Handling Conventions
- Node: async/await; validate input with zod schemas from `@mfm/shared`; failures return
  `{ ok: false, error: <message> }` with proper status (401 auth, 404, 400).
- Go: `(value, error)` returns; wrap with `fmt.Errorf("...: %w", err)`; sentinel limits as
  constants (maxSearchLimit, MinTokenLength).

## Naming Standards
- TS files kebab-case (`driver-registry.ts`), Go files snake_case (`mountinfo.go`).
- Workspaces: `@mfm/backend`, `@mfm/frontend`, `@mfm/shared` (zod + types are the only
  cross-workspace contract — never duplicate shared types locally).

## Performance / Caching
- `folder-size-cache.ts` caches directory sizes per storage; storage metrics refreshed on
  boot and via `/api/storages` reads.
