import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FilenSDK } from "@filen/sdk";
import type { StorageConfig } from "@mfm/shared";
import { DriverError } from "../src/drivers/driver-error.js";
import { FilenStorageDriver, mapFilenError } from "../src/drivers/filen-storage-driver.js";

const storage = (options: Record<string, unknown> = {}): StorageConfig => ({
  id: "filen-test",
  name: "filen-test",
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
  options: { email: "user@example.com", password: "secret", ...options }
});

interface FakeCalls {
  logins: Array<{ email?: string; twoFactorCode?: string }>;
  pathLookups: string[];
}

const makeSdk = (
  calls: FakeCalls,
  overrides: { login?: () => Promise<void>; listDirectory?: () => Promise<unknown[]> } = {}
): FilenSDK => {
  const fake = {
    login: async (params: { email?: string; twoFactorCode?: string }) => {
      calls.logins.push(params);
      if (overrides.login) await overrides.login();
    },
    user: () => ({
      baseFolder: async () => "base-uuid",
      info: async () => ({ maxStorage: 100, storageUsed: 25 })
    }),
    fs: () => ({
      pathToItemUUID: async ({ path }: { path: string }) => {
        calls.pathLookups.push(path);
        return "dir-uuid";
      }
    }),
    cloud: () => ({
      listDirectory: overrides.listDirectory ?? (async () => [])
    })
  };
  return fake as unknown as FilenSDK;
};

const newCalls = (): FakeCalls => ({ logins: [], pathLookups: [] });

describe("Filen driver error mapping", () => {
  it("reports TWO_FACTOR_REQUIRED when the account needs a code and none was given", async () => {
    const calls = newCalls();
    const driver = new FilenStorageDriver(() =>
      makeSdk(calls, {
        login: async () => {
          throw new Error("Two-factor authentication code required");
        }
      })
    );
    await assert.rejects(driver.init(storage()), (error: unknown) => {
      assert.ok(error instanceof DriverError);
      assert.equal(error.code, "TWO_FACTOR_REQUIRED");
      return true;
    });
    assert.equal(calls.logins[0]?.twoFactorCode, undefined);
  });

  it("reports AUTH_FAILED when a supplied two-factor code is rejected", () => {
    const error = mapFilenError(new Error("Invalid 2FA code"), "login", true);
    assert.equal(error.code, "AUTH_FAILED");
  });

  it("reports AUTH_FAILED for login failures with the SDK message", () => {
    const error = mapFilenError(new Error("Wrong email or password"), "login", false);
    assert.equal(error.code, "AUTH_FAILED");
    assert.match(error.message, /Wrong email or password/);
  });

  it("names the Filen host for connection refusals", () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), { code: "ECONNREFUSED" });
    const error = mapFilenError(refused, "login", false);
    assert.equal(error.code, "UNREACHABLE");
    assert.match(error.message, /gateway\.filen\.io/);
    assert.match(error.message, /ECONNREFUSED/);
  });

  it("reports RATE_LIMITED for throttled requests", () => {
    const error = mapFilenError(new Error("Too many requests"), "operation", false);
    assert.equal(error.code, "RATE_LIMITED");
  });

  it("maps SDK ENOENT to PATH_NOT_FOUND", () => {
    const error = mapFilenError(Object.assign(new Error("no such file"), { code: "ENOENT" }), "operation", false);
    assert.equal(error.code, "PATH_NOT_FOUND");
  });

  it("rejects a config without email or password before contacting Filen", async () => {
    const calls = newCalls();
    const driver = new FilenStorageDriver(() => makeSdk(calls));
    await assert.rejects(driver.init(storage({ email: "" })), (error: unknown) => {
      assert.ok(error instanceof DriverError);
      assert.equal(error.code, "INVALID_CONFIG");
      return true;
    });
    assert.equal(calls.logins.length, 0);
  });
});

describe("Filen driver behaviour with a mocked SDK", () => {
  it("logs in once and reuses the session for later calls", async () => {
    const calls = newCalls();
    const driver = new FilenStorageDriver(() => makeSdk(calls));
    await driver.list(storage(), "/");
    await driver.list(storage(), "/");
    assert.equal(calls.logins.length, 1);
  });

  it("lists under rootFolder and maps files and folders", async () => {
    const calls = newCalls();
    const driver = new FilenStorageDriver(() =>
      makeSdk(calls, {
        listDirectory: async () => [
          { uuid: "f1", name: "notes.txt", type: "file", size: 42, lastModified: Date.UTC(2024, 0, 2) },
          { uuid: "d1", name: "Photos", type: "directory", size: 0, lastModified: Date.UTC(2024, 0, 1) }
        ]
      })
    );

    const entries = await driver.list(storage({ rootFolder: "/Backups" }), "/2024");

    assert.deepEqual(calls.pathLookups, ["/Backups/2024"]);
    assert.deepEqual(entries[0], {
      storageId: "filen-test",
      path: "/2024/notes.txt",
      name: "notes.txt",
      type: "file",
      sizeBytes: 42,
      modifiedAt: "2024-01-02T00:00:00.000Z"
    });
    assert.equal(entries[1]?.type, "folder");
    assert.equal(entries[1]?.sizeBytes, null);
  });

  it("reports account usage from user info", async () => {
    const driver = new FilenStorageDriver(() => makeSdk(newCalls()));
    const usage = await driver.usage(storage());
    assert.deepEqual(usage, { totalBytes: 100, usedBytes: 25, freeBytes: 75, usedPercent: 25 });
  });
});
