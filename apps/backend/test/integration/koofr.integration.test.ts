import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { StorageConfig } from "@mfm/shared";
import { KoofrStorageDriver } from "../../src/drivers/koofr-storage-driver.js";
import { runDriverContract } from "./driver-contract.js";

// Requires MFM_INTEGRATION=1 plus a dedicated Koofr test account:
// KOOFR_TEST_EMAIL and KOOFR_TEST_APP_PASSWORD (optional: KOOFR_TEST_BASE_URL, KOOFR_TEST_MOUNT_ID).
const email = process.env.KOOFR_TEST_EMAIL ?? "";
const applicationPassword = process.env.KOOFR_TEST_APP_PASSWORD ?? "";
const enabled = process.env.MFM_INTEGRATION === "1" && email !== "" && applicationPassword !== "";

const storage: StorageConfig = {
  id: "it-koofr",
  name: "it-koofr",
  provider: "koofr",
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
    email,
    applicationPassword,
    baseUrl: process.env.KOOFR_TEST_BASE_URL ?? "https://app.koofr.net",
    mountId: process.env.KOOFR_TEST_MOUNT_ID ?? "",
    rootFolder: "/"
  }
};

describe("Koofr driver against the Koofr API", { skip: enabled ? false : "set MFM_INTEGRATION=1, KOOFR_TEST_EMAIL and KOOFR_TEST_APP_PASSWORD" }, () => {
  runDriverContract(new KoofrStorageDriver(), storage, {
    rootFiles: [],
    rootFolders: []
  });

  it("reports quota for the mount or an explicit reason", async () => {
    const details = await new KoofrStorageDriver().getDetails(storage);
    if (details.usage.available) {
      assert.ok(details.usage.totalBytes > 0);
    } else {
      assert.ok(details.usage.reason.length > 0);
    }
  });
});
