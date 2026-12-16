# Active Context

*Last updated: after commit 0c91c5f "Improvements to search bar" (main branch)*

## Current State
Core product is functional and deployed via Docker: 10 storage drivers, full file-op API,
viewer/editor (media, docs, text, OnlyOffice), SSE task tracking, Go agent with automatic
drive discovery. Recent development is UI-heavy: file viewer, folder picker, search bar.

## Critical Files Most Recently Modified (last 3 commits)
- `apps/frontend/src/App.tsx` — main orchestration, large changes (+223 lines)
- `apps/frontend/src/components/viewer/FileViewerModal.tsx` (+498), `OnlyOfficeViewer.tsx` (new)
- `apps/frontend/src/components/ui/FolderPickerDialog.tsx` (new)
- `apps/frontend/src/lib/text-editor.ts` (new, +170), `structured-format.ts` (new),
  `file-kind.ts` — file type detection/editing pipeline
- `apps/frontend/src/components/layout/{TopBar,Sidebar}.tsx`, `explorer/ExplorerTable.tsx` —
  search bar improvements (latest commit 0c91c5f)
- `apps/frontend/src/components/icons/AppIcons.tsx` — icon set extended
- `apps/backend/src/routes/fs.ts` — signed-content, transcode, validate-sizes
- `agent/` — build fixes (7f9c62d); mounts auto-discovery (dce8336)

## Bug / Feature In Progress
- **Search bar improvements** (commit 0c91c5f, current head): Sidebar + TopBar +
  ExplorerTable. Immediate work is verifying the flow: query typed in TopBar/Sidebar
  filters the explorer table live and interacts correctly with multi-select and tabs.
- **Agent build verification**: confirm `go build ./...` and the built binary pass end-to-end
  after 7f9c62d (`fm-agent version|doctor|drives|serve`).

## Immediate Next Steps
1. Exercise the search flow in the UI (`npm run dev` + `npm run dev:frontend`); fix any
   regressions in `TopBar.tsx` / `ExplorerTable.tsx`.
2. Verify agent: `cd agent && go build ./... && go test ./...`, then `fm-agent doctor`.
3. Check Drive data display fixes (1da2300) against a live Google Drive storage.
4. After any code change, update this file (≤50 lines) and `progress.md`.

## Open Questions / Watch-outs
- Theme tokens are lint-enforced — new UI must use `theme/tokens.css` variables.
- Signed-content auth bypass is intentional; don't "fix" it without replacing the mechanism.
