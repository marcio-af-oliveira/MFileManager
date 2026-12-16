# MFileManager — Architecture

## Objective
Self-hosted multi-cloud file manager: a web UI to browse, transfer, edit, and archive files
across many storage backends (local, S3, SFTP, SMB, FTP, WebDAV, Filen, Koofr, Google Drive,
OneDrive) and remote hosts via a lightweight Go agent.

## Tech Stack
- **Frontend**: React 18 + Vite + Tailwind, TypeScript (apps/frontend)
- **Backend (Node)**: Fastify 5 + better-sqlite3 + zod, TypeScript ESM (apps/backend)
- **Shared**: zod schemas/types (packages/shared)
- **Agent (Go)**: Go 1.27, stdlib `net/http` only, yaml.v3 (agent/)
- **Data**: SQLite at `$DATA_DIR/app.db`, plus `state.json` and `storages.json`
- **Deploy**: Docker / docker-compose, single container serving API + built frontend

## Directory Map
```
apps/backend/src/   Node API — server.ts entry, routes/, drivers/, services/, utils/
apps/frontend/src/  React SPA — App.tsx, components/, hooks/, lib/, theme/
packages/shared/    @mfm/shared: shared types + zod schemas
agent/              Go module — cmd/fm-agent/main.go, internal/{server,fsops,discovery,config}
scripts/            repo checks (check-stubs.mjs, check-theme-tokens.mjs)
docker/, data/      deployment and runtime data
```

## API surface (Node backend, port 3400, all under /api unless noted)
- `POST /api/auth/login|logout`, `GET /api/auth/me` — cookie session (`mfm_session`), bcrypt
- `GET/POST/PATCH/DELETE /api/storages...` — CRUD, reorder, test, diagnostics, pins
- `GET /api/fs/list|folder-size|download|transcode|validate-sizes`,
  `POST /api/fs/mkdir|delete|copy|move|upload|extract|compress`, `GET /api/fs/signed-content`
- `GET /api/search`, `/api/tasks` (+SSE `/api/tasks/stream`, cancel/retry)
- `GET /api/integrations`, `POST /api/fs/onlyoffice-config`
- `GET /health` (unauthenticated, outside /api)

## Node <-> Go data flow
1. `fm-agent serve` runs on each managed host: authenticated HTTP API (bearer token, min 32
   chars, sha256-compared) exposing `/v1/health`, `/v1/drives`, `/v1/fs/*`, archive jobs.
2. Node backend's `agent-storage-driver.ts` (in drivers/) calls those `/v1/*` endpoints;
   the agent maps virtual paths to configured roots via `internal/fsops`.
3. `internal/discovery` reports mounted removable drives so mounts appear automatically.
4. Long work (compress/extract) is async job-based on the agent and surfaced through the
   Node task manager / SSE stream to the UI.

## External dependencies
- Storage SDKs: @filen/sdk, @aws-sdk/client-s3, webdav, basic-ftp, ssh2-sftp-client, smb2
- better-sqlite3 (local persistence), archiver (zip), OnlyOffice Document Server (optional)
