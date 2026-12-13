import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { StorageConfig } from "@mfm/shared";
import { SftpStorageDriver } from "../../src/drivers/sftp-storage-driver.js";
import { runDriverContract } from "./driver-contract.js";

// Requires `docker compose -f docker-compose.test.yml up -d` and MFM_INTEGRATION=1 (set by `npm run test:integration`).
const enabled = process.env.MFM_INTEGRATION === "1";

const storage: StorageConfig = {
  id: "it-sftp",
  name: "it-sftp",
  provider: "sftp",
  accentColor: "#38bdf8",
  mountPath: "/",
  order: 0,
  disabled: false,
  online: false,
  status: "unchecked",
  statusMessage: null,
  lastCheckedAt: null,
  rootPath: "/",
  usage: { totalBytes: null, usedBytes: null, freeBytes: null, usedPercent: null },
  externalMounts: [],
  pinnedFolders: [],
  options: {
    host: process.env.MFM_TEST_SFTP_HOST ?? "localhost",
    port: Number(process.env.MFM_TEST_SFTP_PORT ?? 12222),
    username: process.env.MFM_TEST_SFTP_USER ?? "mfm",
    password: process.env.MFM_TEST_SFTP_PASSWORD ?? "mfm-secret",
    // The atmoz/sftp account is chrooted to /home/mfm, so the seeded share is /upload.
    rootPath: "/upload"
  }
};

describe("SFTP driver against docker SFTP server", { skip: enabled ? false : "set MFM_INTEGRATION=1 and start docker-compose.test.yml" }, () => {
  const driver = new SftpStorageDriver();

  runDriverContract(driver, storage, {
    rootFiles: ["hello.txt"],
    rootFolders: ["docs"]
  });

  it("reconnects transparently after the session drops", async () => {
    await driver.init(storage);
    const sessions = (driver as unknown as { sessions: Map<string, { client: { end(): Promise<void> } }> }).sessions;
    await sessions.get(storage.id)?.client.end();

    const check = await driver.init(storage);
    assert.ok(check.entryCount >= 2);
  });

  it("getDetails returns capacity from statvfs or an explicit reason", async () => {
    const details = await driver.getDetails(storage);
    if (details.usage.available) {
      assert.ok(details.usage.totalBytes > 0);
    } else {
      assert.ok(details.usage.reason.length > 0);
    }
  });
});
