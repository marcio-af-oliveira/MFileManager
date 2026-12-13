# Integration tests

The integration suite runs the same driver contract (`apps/backend/test/integration/driver-contract.ts`) against real WebDAV and SFTP servers started by `docker-compose.test.yml`.

## Run

```bash
docker compose -f docker-compose.test.yml up -d
npm run test:integration -w @mfm/backend
docker compose -f docker-compose.test.yml down
```

Without `MFM_INTEGRATION=1` the suites are skipped, so `npm test` stays offline.

## Services

| Service | Image            | Host port | Account            | Seeded content                                  |
|---------|------------------|-----------|--------------------|-------------------------------------------------|
| WebDAV  | hacdias/webdav   | 18080     | mfm / mfm-secret   | `apps/backend/test/docker/webdav/data/`         |
| SFTP    | atmoz/sftp       | 12222     | mfm / mfm-secret   | `apps/backend/test/docker/sftp/seed.sh` (under `/upload`) |

The SFTP account is chrooted, so the share root the driver sees is `/upload` (set as `rootPath` in the test).

Override connection details with `MFM_TEST_WEBDAV_URL`, `MFM_TEST_WEBDAV_USER`, `MFM_TEST_WEBDAV_PASSWORD`, `MFM_TEST_SFTP_HOST`, `MFM_TEST_SFTP_PORT`, `MFM_TEST_SFTP_USER`, `MFM_TEST_SFTP_PASSWORD`.

## Reaching the containers

- Backend running on the host (`npm run dev`): use `localhost` with the host ports above. This is the default.
- Backend running in a container on the same compose network: use the service names `webdav` (port 6060) and `sftp` (port 22) and set the `MFM_TEST_*` variables to match.
- Backend running in a container that is not on that network: use `host.docker.internal` (Docker Desktop, or Linux with `extra_hosts: ["host.docker.internal:host-gateway"]`) with the host ports.

## Notes

- The seed for SFTP runs from `/etc/sftp.d` at container start. The script must stay executable (`chmod +x`).
- The WebDAV server reads `/config.yaml` through `--config`. If the image version changes its config format, update `apps/backend/test/docker/webdav/config.yaml`.
- Real SFTP servers outside this compose file (for example a NAS) are not covered by these tests. Check them with the app's Test endpoint or `GET /api/storages/:id/diagnostics`.
