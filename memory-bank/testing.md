# Testing Guide — MFileManager

**Rule: every new feature or fix MUST come with or update tests, and all relevant test
suites must be run green before the task is considered done. No exceptions.**

## Test Inventory

### Backend unit tests — `apps/backend/test/*.test.ts` (node:test + tsx, no network)
| File | Covers |
|---|---|
| `agent-driver.test.ts` | `AgentStorageDriver` against `helpers/fake-agent.ts`; asserts `DriverError` codes |
| `byte-range.test.ts` | HTTP byte-range handling (streaming/download) |
| `drives.test.ts` | Drive/mount aggregation logic |
| `filen-driver.test.ts` | Filen driver with fakes |
| `koofr-driver.test.ts` | Koofr driver against `helpers/fake-koofr.ts` |
| `webdav-driver.test.ts` | WebDAV driver against `helpers/fake-webdav.ts` |
| `storage-config-file.test.ts` | `storages.json` seed application (`applyStorageConfigFile`) |
| `storage-service.test.ts` | `reorderStorages` (order normalization regression), error cases |
| `task-manager.test.ts` | queued-task cancel start-guard, retry clearing cancelled flag, remove(), clearCompleted (completed+cancelled) |
| `task-routes.test.ts` | `DELETE /api/tasks/:taskId`, 404, `DELETE /api/tasks/completed` clearing completed+cancelled |
| `create-file-route.test.ts` | `POST /api/fs/create-file` via Fastify inject + local driver (empty file, validation, cache invalidation) |
| `file-tasks-e2e.test.ts` | End-to-end validation of every file-task endpoint over HTTP against two real local storages: list, mkdir, create-file, rename (+409), copy same/cross-storage, move same/cross-storage incl. nonexistent destination dir (regression), download, delete, backup, folder-size, validate-sizes, search, compress. Extract is skipped when the `7z` binary is missing |
| `bulk-transfer.test.ts` | Bulk copy/move as one task: same/cross-storage, recursive folders, partial failure, name conflict skip, payload validation, cache invalidation both sides, queued + running cancel, unverified-write source retention |
| `cross-storage-copy.test.ts` | `copyBetweenStorages` helper (fake remote driver: file, folder tree, cancel, failures) + `POST /api/fs/copy|move` across storages via Fastify inject (regression for the local-only fallback) |
| `theme-contrast.test.ts` | Theme token contrast (frontend theming, run from backend suite) |

Helpers: `test/helpers/fake-agent.ts`, `fake-koofr.ts`, `fake-webdav.ts` (in-memory fake
servers). Command: `npm run test -w @mfm/backend`.

### Backend integration tests — `test/integration/*.test.ts` (need `MFM_INTEGRATION=1`)
- `driver-contract.ts` — the shared contract every real-server driver test must run:
  init/list types+sizes+mtimes, mkdir→upload→download→rename→remove round-trip. **Any new
  or changed driver MUST be exercised through this contract.**
- `agent.integration.test.ts`, `webdav.integration.test.ts`, `sftp.integration.test.ts`,
  `filen.integration.test.ts`, `koofr.integration.test.ts`.
- Real servers come from `docker-compose.test.yml` (WebDAV :18080, SFTP :12222, seeded
  content in `test/docker/webdav/` and `test/docker/sftp/seed.sh`):
  `docker compose -f docker-compose.test.yml up -d` → run tests → `... down`.
  See `docs/integration-tests.md`.

### Go agent tests — `agent/internal/**/*_test.go` (go test, table-driven)
| File | Covers |
|---|---|
| `config/config_test.go` | Config file parsing/validation |
| `discovery/mountinfo_test.go` | /proc mounts parsing into Drive list |
| `fsops/{root,ops,copy,archive}_test.go` | Virtual-path resolution, fs operations, copy, compress/extract |
| `server/{server,drives,archive}_test.go` | HTTP handlers, auth, drive listing, archive jobs |

Command: `cd agent && go test ./...`.

### Static checks (always run — they catch what tests miss)
- `npm run lint` — tsc --noEmit in shared/backend/frontend.
- `npm run check:stubs` — rejects stub implementations in the backend.
- Frontend lint also runs `scripts/check-theme-tokens.mjs` (theme tokens only).
- `theme-contrast.test.ts` guards palette accessibility.

## When to Test What (mandatory)
| You changed... | You must... |
|---|---|
| A driver (`drivers/*-storage-driver.ts`) | Update/extend its unit test + fake helper; if the provider has an integration test, run the driver contract against it |
| A new driver | New unit test with a fake + wire it into `driver-contract.ts` integration (or add one) |
| `routes/*.ts` or services | Unit test covering the route/service behavior; run full backend suite |
| Agent (`internal/*`) | Add/extend a `*_test.go` beside the code (table-driven, stdlib only); `go test ./...` must pass |
| Frontend logic (`lib/`, `hooks/`) | No component test suite exists — verify via typecheck, theme-token check, and manual UI run; state this explicitly in the response |
| Theme/tokens.css | `theme-contrast.test.ts` must pass |
| Packaging/build | Run `npm run build` and, for Docker changes, `docker compose build` if available |

## Definition of Done for any code task
1. New behavior has a test; fixed bug has a regression test that fails without the fix.
2. Relevant suites green: backend unit (+ integration if drivers touched), `go test ./...`
   if agent touched, `npm run lint` always.
3. `memory-bank/activeContext.md` notes which tests were run/added.
