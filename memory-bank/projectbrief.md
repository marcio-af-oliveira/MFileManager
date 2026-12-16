# Project Brief — MFileManager

## Core Objective
Build a self-hosted, unified multi-storage file manager ("virtual file system" web app,
inspired by OpenList): one web UI to browse and manage files across many storage backends
and remote hosts, with a lightweight Go agent extending it to arbitrary machines.

## Scope
- **In scope**: multi-storage CRUD, file operations (list/upload/download/copy/move/delete/
  mkdir/compress/extract), in-browser viewer/editor, search, background tasks with live
  progress, storage metrics (usage/mounts/quota), pinned folders, multi-tab workspace,
  OnlyOffice document editing, per-host remote management via Go agent, single-container
  Docker deployment.
- **Out of scope**: file sync/backup daemons, sharing/permissions for multiple end users
  (single admin model with bcrypt-hashed credentials), client-side encryption.

## Success Criteria
1. User adds a storage (any provider) from the UI and browses it immediately.
2. File operations work identically across all drivers, with progress surfaced via SSE tasks.
3. Agent host's drives appear automatically (discovery) and are browsable as an "agent"
   storage, authenticated by bearer token.
4. Deploys as one container; data persists in a single volume (`/app/data`).

## Key Stakeholders / Interfaces
- End user: React SPA (single-page workspace, tabs, modals).
- Admin: storage wizard, integrations (OnlyOffice), env-configured admin credentials.
- External systems: S3, WebDAV, FTP, SFTP, SMB, Filen, Koofr, Google Drive, OneDrive,
  OnlyOffice Document Server, fm-agent HTTP API.

## Reference Documents
- `memory-bank/productContext.md` — why and for whom
- `memory-bank/architecture.md` — structure and data flow
- `memory-bank/systemPatterns.md` — coding patterns and critical paths
- `memory-bank/techContext.md` — stack, commands, env vars
- `memory-bank/progress.md` — what works / what's left
