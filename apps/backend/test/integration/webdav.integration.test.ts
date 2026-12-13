import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { StorageConfig } from "@mfm/shared";
import { WebDavStorageDriver } from "../../src/drivers/webdav-storage-driver.js";
import { runDriverContract } from "./driver-contract.js";

// Requires `docker compose -f docker-compose.test.yml up -d` and MFM_INTEGRATION=1 (set by `npm run test:integration`).
const enabled = process.env.MFM_INTEGRATION === "1";
const baseUrl = process.env.MFM_TEST_WEBDAV_URL ?? "http://localhost:18080";

const storage: StorageConfig = {
  id: "it-webdav",
  name: "it-webdav",
  provider: "webdav",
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
    baseUrl,
    username: process.env.MFM_TEST_WEBDAV_USER ?? "mfm",
    password: process.env.MFM_TEST_WEBDAV_PASSWORD ?? "mfm-secret",
    rootPath: "/",
    allowInsecureTls: false
  }
};

describe("WebDAV driver against docker WebDAV server", { skip: enabled ? false : "set MFM_INTEGRATION=1 and start docker-compose.test.yml" }, () => {
  runDriverContract(new WebDavStorageDriver(), storage, {
    rootFiles: ["hello.txt"],
    rootFolders: ["docs"]
  });

  it("getDetails returns a result (quota reported or an explicit reason)", async () => {
    const details = await new WebDavStorageDriver().getDetails(storage);
    if (!details.usage.available) {
      assert.ok(details.usage.reason.length > 0);
    }
  });
});
