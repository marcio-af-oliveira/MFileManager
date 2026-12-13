import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { StorageConfig } from "@mfm/shared";
import { FilenStorageDriver } from "../../src/drivers/filen-storage-driver.js";

// Requires a real Filen account. Set MFM_FILEN_EMAIL and MFM_FILEN_PASSWORD (and MFM_FILEN_2FA if the account uses 2FA).
const email = process.env.MFM_FILEN_EMAIL ?? "";
const password = process.env.MFM_FILEN_PASSWORD ?? "";
const enabled = email.length > 0 && password.length > 0;

const storage: StorageConfig = {
  id: "it-filen",
  name: "it-filen",
  provider: "filen",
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
    password,
    twoFactorCode: process.env.MFM_FILEN_2FA ?? "",
    rootFolder: "/"
  }
};

describe("Filen driver against a live account", { skip: enabled ? false : "set MFM_FILEN_EMAIL and MFM_FILEN_PASSWORD" }, () => {
  const driver = new FilenStorageDriver();

  it("init logs in and lists the root", async () => {
    const check = await driver.init(storage);
    assert.ok(check.entryCount >= 0);
  });

  it("usage reports account quota", async () => {
    const usage = await driver.usage(storage);
    assert.ok(usage.totalBytes !== null && usage.totalBytes > 0);
  });
});
