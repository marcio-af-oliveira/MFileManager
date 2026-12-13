# MFileManager

Unified multi-storage file manager and virtual file system web application inspired by OpenList.

Repository: https://github.com/marcio-af-oliveira/MFileManager

## Architecture Overview

```
MFileManager/
	apps/
		backend/
			src/
				app-context.ts
				server.ts
				drivers/
				routes/
				services/
				utils/
		frontend/
			src/
				components/
					icons/
					ui/
					layout/
					explorer/
				hooks/
				lib/
				App.tsx
	packages/
		shared/
			src/index.ts
	.github/workflows/release-container.yml
	Dockerfile
	docker-compose.yml
```

- Backend: Fastify + TypeScript with pluggable `StorageDriver` architecture.
- Frontend: React + TypeScript + Vite + Tailwind, with a unified popup/modal system (`BaseModal`, `ConfirmPopup`, `ContextMenu`).
- Shared contracts: `@mfm/shared` contains `StorageConfig`, `TabState`, `ExternalMount`, `PinnedFolder`, `FileSystemEntry`, `TaskItem`, and event contracts.
- Offline assets: icon set is local SVG React components (`apps/frontend/src/components/icons/AppIcons.tsx`), no remote icon/font CDNs.
- Real-time task tracking: SSE endpoint `/api/tasks/stream` updates task cards with percentage/bytes/items.
- Multi-tab workspace: tabs maintain storage/path/selection state with quick create, duplicate, pin, close.

## API Endpoints

- `GET /api/storages`
- `POST /api/storages`
- `PATCH /api/storages/:id`
- `POST /api/storages/:id/pins`
- `DELETE /api/storages/:id/pins/:pinId`
- `GET /api/fs/list`
- `GET /api/fs/folder-size`
- `GET /api/search`
- `POST /api/fs/copy`
- `POST /api/fs/move`
- `POST /api/fs/delete`
- `POST /api/fs/mkdir`
- `POST /api/fs/upload`
- `GET /api/fs/download`
- `GET /api/tasks`
- `GET /api/tasks/stream`
- `POST /api/tasks/:taskId/cancel`
- `POST /api/tasks/:taskId/retry`
- `DELETE /api/tasks/completed`

## Features

- Multi-storage explorer with per-storage accent colors.
- Multi-tab workspace with per-tab navigation state.
- Unified modal/popup component system.
- Global cross-storage search.
- File and folder size visibility with background folder-size tasks.
- Tasks zone with real-time progress via SSE.
- Local and S3 storage driver architecture.
- 100% offline bundled SVG icons.
- Multi-architecture Docker image support (amd64/arm64).

## Quick Start

```bash
npm install
npm run build
```

Run backend:

```bash
npm run dev -w @mfm/backend
```

Run frontend:

```bash
npm run dev -w @mfm/frontend
```

## Docker Compose

```bash
docker compose up -d
```

Default image in compose:

- `ghcr.io/marcio-af-oliveira/mfilemanager:0.0.1`

Optional override:

```bash
MFM_IMAGE=ghcr.io/marcio-af-oliveira/mfilemanager:latest docker compose up -d
```

See `docker-compose.yml` and `.github/workflows/release-container.yml`.

## Container Release From Tags (Starting at 0.0.1)

Release workflow triggers on semver tags such as `0.0.1` and `v0.0.1`.

Initial release example:

```bash
git tag v0.0.1
git push origin v0.0.1
```

The workflow builds and publishes multi-arch images for `linux/amd64` and `linux/arm64` to:

- `ghcr.io/marcio-af-oliveira/mfilemanager:0.0.1`
- `ghcr.io/marcio-af-oliveira/mfilemanager:0.0`
- `ghcr.io/marcio-af-oliveira/mfilemanager:latest`
