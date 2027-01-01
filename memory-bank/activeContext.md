# Active Context

*Last updated: working tree on main, ahead of commit 76facdf — this session's changes uncommitted*

## Current State
Bulk copy/move now run as ONE backend task per selection (`POST /api/fs/bulk`), working
same-server and cross-server through the StorageDriver interface, with aggregate progress,
cancellation, conflict skipping, and verified-then-deleted moves. Destination picking is a
browse-only multi-storage FolderPickerDialog. Tests: 145 backend (144 pass, 1 skipped:
extract needs the 7z binary). lint + check:stubs + build pass. Docker is NOT available in
this environment, so the docker-compose integration suite could not be run. Go agent
untouched.

## Changes In This Session (uncommitted)
1. **`.clineignore`** created (gitignore-style exclusions: node_modules, dist, lockfiles,
   data, .env, .git; memory-bank deliberately NOT ignored).
2. **Bulk transfer service** (`services/bulk-transfer.ts` new): plan (read-only) then execute
   per item. Same storage → one driver.copy/move call; cross storage → per-file
   download+upload relay preserving empty folders. Aggregate progress (percent/bytes/items/
   current file/speed/ETA), cancel checks at start and between files, name conflicts skip the
   item with a clear log, per-item failures isolated. Moves delete a source only after every
   destination write is verified (size re-checked via listing); unverified/failed items keep
   their source. Task ends "failed" with per-item errors joined in errorLog when any item
   failed, else "completed".
3. **Route** `POST /api/fs/bulk` (`routes/fs.ts`): validates mode/items/destination, 404 on
   unknown storage, one task per call, then invalidates folder-size caches for the whole
   destination AND each source storage (prefix "/" covers ancestors).
4. **Frontend**: `bulkTransferEntries()` in `lib/api.ts`; App bulk confirm now sends ONE bulk
   request instead of looping per entry; picker offers only enabled storages (any configured
   server/mount can be browsed as destination); TasksZone shows current file + ETA while
   running. Cancel queued+running already worked and is covered by tests.
5. **Tests** (`test/bulk-transfer.test.ts`, 10 cases): same-storage copy, cross-storage
   recursive copy, cross-storage move (source removal), partial failure (missing source),
   name conflict (skipped + source kept), payload validation, cache invalidation both sides,
   queued-cancel prevents start, running-cancel stops between files and deletes no source,
   unverified write keeps source.

## Immediate Next Steps
1. Commit this session's changes.
2. Manual UI verification (no component test suite): Bulk Copy/Move across two storages with
   the picker, Tasks Zone progress + cancel, conflict skipping toast/error log.
3. Run integration suite when Docker is available: `docker compose -f docker-compose.test.yml
   up -d && npm run test:integration -w @mfm/backend && docker compose -f docker-compose.test.yml down`.
4. Carried over: search bar flow; agent build end-to-end; Drive data display; extract needs 7z.

## Watch-outs
- Theme tokens are lint-enforced — new UI must use `theme/tokens.css` variables.
- Signed-content auth bypass is intentional; don't "fix" it without replacing the mechanism.
- Extract on non-archive-capable drivers requires the `7z` binary on the backend host.
