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

Run these from the repository root. You need two terminals: one for the backend and one for the frontend.

### 1. Install and build

```bash
npm install
npm run build
```

### 2. Start the backend (terminal 1)

The backend reads its settings from environment variables. It needs a data folder and an admin account on every start.

```bash
mkdir -p data
DATA_DIR="$PWD/data" ADMIN_USERNAME=admin ADMIN_PASSWORD='choose-a-password' npm run dev -w @mfm/backend
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `ADMIN_USERNAME` | Yes | Login name |
| `ADMIN_PASSWORD` | Yes* | Login password |
| `ADMIN_PASSWORD_FILE` | Yes* | Path to a file that contains the password. Use instead of `ADMIN_PASSWORD` |
| `DATA_DIR` | Recommended locally | Folder for the database, session secret, and storage config. Defaults to `/app/data`, which exists only inside the Docker container |
| `PORT` | No | Backend port. Default `3400` |
| `SESSION_TTL` | No | Session length, for example `12h` or `7d`. Default `7d` |
| `ONLYOFFICE_URL` | No | Base URL of a self-hosted ONLYOFFICE Document Server (for example `http://192.168.1.50:8080`). Enables the OnlyOffice viewer for PDF, Word, Excel and PowerPoint files. In the Docker image built with `WITH_ONLYOFFICE=1` this is set for you to the bundled Document Server |
| `ONLYOFFICE_JWT_SECRET` | No | JWT secret of the Document Server. Required when the Document Server has JWT enabled (the default in recent versions). In the bundled setup the entrypoint applies this secret to the Document Server automatically |
| `PUBLIC_URL` | No | Public base URL of this backend (for example `http://192.168.1.10:3400`). The Document Server uses it to fetch files; without it the backend uses the request's Host header |

\* Set one of `ADMIN_PASSWORD` or `ADMIN_PASSWORD_FILE`.

The admin account is updated from these variables on every start. Changing the password variable changes the login password the next time the backend starts.

### 3. Start the frontend (terminal 2)

```bash
npm run dev -w @mfm/frontend
```

The Vite dev server runs on port `5173` and forwards `/api` requests to the backend on port `3400`.

### 4. Sign in

Open http://localhost:5173 and sign in with `ADMIN_USERNAME` and the password you set.

### Troubleshooting

- `ENOENT: ... mkdir '/app/data'`: set `DATA_DIR` as shown in step 2.
- Backend exits with "Missing ADMIN_USERNAME or ADMIN_PASSWORD": set both admin variables in the same command.
- Login page cannot reach the server: check that the backend is running on port `3400`.

## Agent Installation

`fm-agent` is a Go binary that runs on each host whose files the app manages. It exposes configured directories and discovers mounted drives. The agent runs as root so it can read and write every configured root.

Status: `fm-agent serve` provides the HTTP API that the app's Agent storage uses. Pairing is not implemented yet, so enter the host, port, and token in the app's Agent form.

### Build

Requires Go 1.27.5 or newer. From the repository root:

```bash
sh agent/scripts/build.sh
```

This writes six binaries to `agent/dist/`:

- `fm-agent-linux-amd64`
- `fm-agent-linux-arm64`
- `fm-agent-linux-armv7`
- `fm-agent-darwin-arm64`
- `fm-agent-darwin-amd64`
- `fm-agent-windows-amd64.exe`

Binaries are built with `CGO_ENABLED=0`, so they have no C library dependencies.

### Install from a release (Linux or macOS)

Each release publishes the agent binaries, `SHA256SUMS`, and `install-agent.sh`. The installer detects the OS and architecture, verifies the checksum, installs `fm-agent` to `/usr/local/bin`, creates a config with a generated token if none exists, and starts `fm-agent` as a service. It prints the port and token to enter in the app's Agent form:

```bash
curl -fsSL https://github.com/marcio-af-oliveira/MFileManager/releases/latest/download/install-agent.sh | sudo sh
```

To pin a version, set `FM_AGENT_VERSION` to the release tag:

```bash
curl -fsSL https://github.com/marcio-af-oliveira/MFileManager/releases/download/0.0.2/install-agent.sh | sudo FM_AGENT_VERSION=0.0.2 sh
```

Other installer settings: `FM_AGENT_BIN_DIR` (install directory), `FM_AGENT_CONFIG` (config path), `FM_AGENT_SERVICE_DIR` (directory for the service unit or launchd plist). An existing config is never overwritten.

The service starts at boot and restarts if it stops. On Linux it is the systemd unit `fm-agent`; on macOS it is the launchd daemon `dev.mfilemanager.fm-agent`. Re-running the installer upgrades the binary and restarts the service. If an existing config has no token, the service is installed but not started until a token is set.

Windows has no installer script; download `fm-agent-windows-amd64.exe` from the release manually.

### Install from source (Linux example)

```bash
sudo install -m 0755 agent/dist/fm-agent-linux-amd64 /usr/local/bin/fm-agent
sudo mkdir -p /etc/fm-agent
```

Use the binary that matches your host architecture (for example `fm-agent-linux-arm64` on ARM64 or `fm-agent-linux-armv7` on 32-bit ARM).

### Configure

Create the config file at the default path for your OS:

| OS      | Default config path                                      |
| ------- | -------------------------------------------------------- |
| Linux   | `/etc/fm-agent/config.yaml`                              |
| macOS   | `/Library/Application Support/fm-agent/config.yaml`      |
| Windows | `%ProgramData%\fm-agent\config.yaml`                     |

Example `/etc/fm-agent/config.yaml`:

```yaml
token: 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
listen: ":7070"
roots:
  - path: /mnt/data
    mode: rw
  - path: /media/backup
    mode: ro
```

- `token` is required and must be at least 32 characters. The installer generates one. Enter the same value in the app's Agent form. Anyone with the token can read and write every configured root.
- `listen` is the address the agent serves on. The default is `:7070`.
- `tls` is optional. Set `tls.cert` and `tls.key` to PEM file paths to serve HTTPS. Both are required when `tls` is set.
- `path` must be an absolute path to an existing directory. Symlinks are resolved when the root is loaded.
- `mode` is `rw` (read and write, the default) or `ro` (read only).
- `roots` is optional. The agent can run with no configured roots and still serve drives.
- Removable drives are served automatically while mounted. Plugging a drive in makes it available, and unplugging it removes it, with no restart. A removable drive is `rw` unless the kernel mounted it read-only. The system root `/` is always served as `rw`. Other internal disks are not served. In the app, set the storage's root path to `/` for the system disk, or to the drive's mount path, for example `/media/user/USB`.
- Configured roots are checked on every request. A root that is missing, or that sits under `/media`, `/run/media`, or `/Volumes` while not mounted, is reported as not available and served again when it appears. The agent does not fail to start because of it. `GET /v1/drives` lists only the roots the agent serves.
- Unknown keys are rejected, so typos fail at load time.
- The installer writes the config readable by root only, since it holds the token.

To use a different file, pass `--config PATH` to `doctor`.

### Verify

```bash
sudo fm-agent doctor
```

`doctor` checks that the agent runs as root, the config loads, each root is readable, each `rw` root accepts a test write (it creates and removes a temporary file), and drive discovery works. It exits non-zero if any check fails.

To list the drives the agent sees:

```bash
fm-agent drives
```

Discovery reports real filesystems only. Pseudo filesystems such as `proc`, `sysfs`, and `overlay` are excluded. Drives under `/media`, `/run/media`, or `/Volumes`, and devices the kernel marks as removable, are flagged `removable`.

To check the service:

```bash
sudo systemctl status fm-agent                          # Linux
sudo journalctl -u fm-agent -f                          # Linux logs
sudo launchctl print system/dev.mfilemanager.fm-agent   # macOS
```

## Docker Compose

```bash
docker compose up -d
```

Default image in compose:

- `ghcr.io/marcio-af-oliveira/mfilemanager:0.0.2`

Optional override:

```bash
MFM_IMAGE=ghcr.io/marcio-af-oliveira/mfilemanager:latest docker compose up -d
```

### Bundled ONLYOFFICE (same container)

The compose file builds the image with `WITH_ONLYOFFICE=1`, which installs the ONLYOFFICE
Document Server inside the MFileManager container itself — no separate Document Server container
or host is needed. The entrypoint starts PostgreSQL, RabbitMQ, the Document Server services and
the file manager together, and points the app at the local server automatically. Set
`ONLYOFFICE_JWT_SECRET` to enable signed communication between the app and the editor.

Notes:

- The image grows by roughly 2.5 GB and the Document Server needs about 2 GB of RAM at runtime.
- The Document Server listens only inside the container; only port `3400` is exposed.
- Build without it (`WITH_ONLYOFFICE=0`) for the small image; PDF, DOCX and XLSX still preview with
  the built-in viewers.

```bash
docker compose build          # uses WITH_ONLYOFFICE=1 from docker-compose.yml
docker compose up -d
```

### Video transcoding

Videos that browsers cannot decode (3gp/H.263, WMV, MPG...) play through server-side transcoding
with `ffmpeg`. The Docker image ships ffmpeg; on a bare-metal install install it separately
(`sudo apt install ffmpeg`). Without ffmpeg those videos fall back to the download hint and
`/api/integrations` reports `transcode.enabled: false`.

See `docker-compose.yml` and `.github/workflows/release-container.yml`.

## Container Release From Tags (Starting at 0.0.2)

Release workflow triggers on semver tags such as `0.0.2` and `v0.0.2`.

Initial release example:

```bash
git tag v0.0.2
git push origin v0.0.2
```

The workflow builds and publishes multi-arch images for `linux/amd64` and `linux/arm64` to:

- `ghcr.io/marcio-af-oliveira/mfilemanager:0.0.2`
- `ghcr.io/marcio-af-oliveira/mfilemanager:latest`
