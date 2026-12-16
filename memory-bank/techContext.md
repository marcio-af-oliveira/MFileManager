# Tech Context — MFileManager

## Stack
| Layer | Technology |
|---|---|
| Frontend | React 18, Vite 8, TypeScript 5.6, Tailwind 3, pdfjs-dist, mammoth, read-excel-file, dompurify, clsx |
| Backend | Node 22, Fastify 5, TypeScript 5.6 ESM, tsx (dev), better-sqlite3, zod 4 |
| Shared | `@mfm/shared` — zod schemas + interfaces (`StorageConfig`, `FileSystemEntry`, `TaskItem`, `ExternalMount`, `PinnedFolder`, `TabState`) |
| Agent | Go 1.27, stdlib only + gopkg.in/yaml.v3 |
| Data | SQLite (`$DATA_DIR/app.db`), `state.json`, optional `storages.json` |
| Deploy | Docker / docker-compose (optionally bundles OnlyOffice Document Server) |

## Commands (from repo root unless noted)
```bash
npm install                                   # install (npm workspaces)
npm run build                                 # shared → backend → frontend
npm run lint                                  # tsc --noEmit in all three workspaces
npm run dev                                   # backend, tsx watch, :3400
npm run dev:frontend                          # vite dev server
npm run test -w @mfm/backend                  # unit (node:test + tsx, no network)
npm run test:integration -w @mfm/backend      # sets MFM_INTEGRATION=1
# integration tests need real servers (WebDAV :18080, SFTP :12222), see memory-bank/testing.md:
docker compose -f docker-compose.test.yml up -d && npm run test:integration -w @mfm/backend \
  && docker compose -f docker-compose.test.yml down
npm run check:stubs                           # repo guard for stub implementations
cd agent && go build ./... && go test ./...   # Go agent
cd agent && go build ./cmd/fm-agent           # binary; version via -ldflags -X
```
Frontend lint additionally runs `scripts/check-theme-tokens.mjs` (theme token enforcement).

## Environment Variables
- `PORT` (3400), `HOST` (0.0.0.0), `DATA_DIR` (/app/data)
- `FRONTEND_DIST`, `STORAGES_CONFIG_FILE`
- `ADMIN_USERNAME`, `ADMIN_PASSWORD` (or `ADMIN_PASSWORD_FILE`), `SESSION_TTL` (7d),
  `SESSION_SECRET`, `COOKIE_SECURE`
- `ONLYOFFICE_JWT_SECRET`, `ONLYOFFICE_URL`; docker build arg `WITH_ONLYOFFICE` ("1"/"0")

## Go Agent Configuration
- Subcommands: `fm-agent <version|doctor|drives|serve> [--config PATH]`
- Token: min 32 chars (`openssl rand -hex 32`); every `/v1/*` route requires
  `Authorization: Bearer <token>`.
- Endpoints: `/v1/health`, `/v1/drives`, `/v1/fs/list`, `/v1/fs/read`, plus fs write ops
  and async archive jobs; max JSON body 64 KiB; search limit default 100 / max 1000.

## Constraints & Gotchas
- Node side is pure ESM (`"type": "module"`) — use `.js` extensions in relative imports.
- npm `overrides` pin axios ^0.36, minimatch ^11, glob ^15 (security) — do not remove.
- Never read `node_modules/`, `dist/`, `package-lock.json`, `go.sum`; avoid `vendor/`, `build/`.
- `.gitignore` excludes `data/`, `dist/`, `.env`, `apps/backend/data` — no committed runtime state.
- CI: `.github/workflows/release-container.yml` builds/publishes the container image.
- OnlyOffice signed-content route bypasses session auth by design (JWT-signed URL instead).
