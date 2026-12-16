# Conventions

## Commands (run from repo root unless noted)
- Install: `npm install` (npm workspaces)
- Build all: `npm run build` (order: shared -> backend -> frontend)
- Build Go agent: `cd agent && go build ./...` ; binary: `go build ./cmd/fm-agent`
- Typecheck/lint: `npm run lint` (backend/frontend are `tsc --noEmit`)
- Test Node: `npm run test -w @mfm/backend` (node:test + tsx)
  Integration: `npm run test:integration -w @mfm/backend` (sets MFM_INTEGRATION=1)
- Test Go: `cd agent && go test ./...`
- Dev servers: `npm run dev` (backend, tsx watch, port 3400) / `npm run dev:frontend` (vite)
- Repo guards: `npm run check:stubs`; frontend lint also runs `check-theme-tokens.mjs`

## Code Patterns
- Backend: TypeScript ESM, Fastify plugins registered in server.ts; route files export
  `registerXxxRoutes(app, ctx)` receiving `AppContext` (DI — never import services directly).
- Responses: `{ ok: true, data }` / `{ ok: false, error }`; auth via `onRequest` hook in
  server.ts checking `mfm_session` cookie.
- Storage backends: implement the interface in drivers/storage-driver.ts; register in
  services/driver-registry.ts; errors via driver-error.ts. One file per driver.
- Frontend: functional React components, icons in components/icons/AppIcons.tsx, styles via
  Tailwind + CSS custom properties in theme/tokens.css (never hardcode colors).
- Go: stdlib only (net/http, Go 1.22+ routing patterns like `GET /v1/fs/list`); internal/
  packages per concern; table tests in `*_test.go` beside the code.

## Error Handling & Naming
- Node: async/await; Fastify handlers return/throw, validate input with zod schemas from
  @mfm/shared; no untyped `any` in shared surfaces.
- Go: wrap errors with `fmt.Errorf("...: %w", err)`; return `(value, error)`; constants for
  limits (e.g. maxSearchLimit).
- Naming: TS files kebab-case (driver-registry.ts), Go files snake_case (mountinfo.go);
  packages `@mfm/backend`, `@mfm/frontend`, `@mfm/shared`.
