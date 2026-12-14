import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import type { StorageConfig } from "@mfm/shared";
import { DriverError } from "../src/drivers/driver-error.js";
import { KoofrStorageDriver } from "../src/drivers/koofr-storage-driver.js";
import { FAKE_KOOFR_APP_PASSWORD, FAKE_KOOFR_EMAIL, startFakeKoofr, type FakeKoofr } from "./helpers/fake-koofr.js";

const MIB = 1024 * 1024;

const makeStorage = (options: Record<string, unknown>): StorageConfig => ({
  id: "test-koofr",
  name: "test-koofr",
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
  options
});

const expectDriverError = (code: DriverError["code"], messagePattern?: RegExp) => (error: unknown) =>
  error instanceof DriverError && error.code === code && (messagePattern ? messagePattern.test(error.message) : true);

const withEnv = async (values: Record<string, string | undefined>, run: () => Promise<void>): Promise<void> => {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

describe("Koofr driver against an in-process Koofr API", () => {
  const driver = new KoofrStorageDriver();
  let server: FakeKoofr;
  let storage: StorageConfig;

  before(async () => {
    server = await startFakeKoofr({ quotaBytes: 64 });
    storage = makeStorage({
      email: FAKE_KOOFR_EMAIL,
      applicationPassword: FAKE_KOOFR_APP_PASSWORD,
      baseUrl: server.baseUrl
    });
  });

  after(async () => {
    await server.close();
  });

  afterEach(() => {
    server.rateLimitNext(0);
  });

  it("init logs in, lists the root and returns the mount choices with the primary marked", async () => {
    const result = await driver.init(storage);
    assert.equal(result.entryCount, 0);
    assert.deepEqual(result.mountOptions, [
      { label: "Primary storage (primary)", value: "m-primary" },
      { label: "Dropbox", value: "m-linked" }
    ]);
  });

  it("reports AUTH_FAILED with the application password hint for a wrong password", async () => {
    const wrong = makeStorage({ email: FAKE_KOOFR_EMAIL, applicationPassword: "account-password", baseUrl: server.baseUrl });
    await assert.rejects(driver.init(wrong), expectDriverError("AUTH_FAILED", /application password/));
  });

  it("rejects missing credentials with INVALID_CONFIG", async () => {
    await assert.rejects(driver.init(makeStorage({ email: FAKE_KOOFR_EMAIL })), expectDriverError("INVALID_CONFIG"));
  });

  it("reports UNREACHABLE and names the host that failed", async () => {
    const unreachable = makeStorage({ email: FAKE_KOOFR_EMAIL, applicationPassword: "x", baseUrl: "http://127.0.0.1:1" });
    await withEnv({ HTTP_PROXY: undefined, http_proxy: undefined, NO_PROXY: undefined, no_proxy: undefined }, async () => {
      await assert.rejects(driver.init(unreachable), expectDriverError("UNREACHABLE", /127\.0\.0\.1:1/));
    });
  });

  it("creates nested folders, tolerating folders that already exist", async () => {
    await driver.mkdir(storage, "/docs/2024");
    await driver.mkdir(storage, "/docs/2024");
    const root = await driver.list(storage, "/");
    assert.deepEqual(root.map((entry) => [entry.name, entry.type]), [["docs", "folder"]]);
    const inner = await driver.list(storage, "/docs");
    assert.deepEqual(inner.map((entry) => entry.path), ["/docs/2024"]);
  });

  it("uploads, downloads and overwrites a file", async () => {
    await driver.upload(storage, "/docs", [{ filename: "hello.txt", data: Buffer.from("hello") }]);
    assert.equal((await driver.download(storage, "/docs/hello.txt")).toString("utf8"), "hello");

    await driver.upload(storage, "/docs", [{ filename: "hello.txt", data: Buffer.from("hello again") }]);
    assert.equal((await driver.download(storage, "/docs/hello.txt")).toString("utf8"), "hello again");

    const [file] = (await driver.list(storage, "/docs")).filter((entry) => entry.name === "hello.txt");
    assert.equal(file?.type, "file");
    assert.equal(file?.sizeBytes, 11);
    assert.ok(file?.modifiedAt);
  });

  it("reports QUOTA_EXCEEDED when the upload does not fit", async () => {
    const big = Buffer.alloc(200, 1);
    await assert.rejects(driver.upload(storage, "/docs", [{ filename: "big.bin", data: big }]), expectDriverError("QUOTA_EXCEEDED"));
  });

  it("moves, copies and removes items", async () => {
    await driver.copy(storage, "/docs/hello.txt", "/docs/copy.txt");
    assert.equal((await driver.download(storage, "/docs/copy.txt")).toString("utf8"), "hello again");

    await driver.move(storage, "/docs/copy.txt", "/docs/2024/moved.txt");
    const names = (await driver.list(storage, "/docs/2024")).map((entry) => entry.name);
    assert.deepEqual(names, ["moved.txt"]);

    await driver.remove(storage, "/docs/2024/moved.txt");
    assert.deepEqual(await driver.list(storage, "/docs/2024"), []);
  });

  it("reports PATH_NOT_FOUND for a missing folder", async () => {
    await assert.rejects(driver.list(storage, "/missing"), expectDriverError("PATH_NOT_FOUND"));
  });

  it("converts quota from MiB and reports usage for the primary mount", async () => {
    const details = await driver.getDetails(storage);
    assert.equal(details.usage.available, true);
    if (details.usage.available) {
      assert.equal(details.usage.totalBytes, 1024 * MIB);
      assert.equal(details.usage.usedBytes, 256 * MIB);
      assert.equal(details.usage.freeBytes, 768 * MIB);
      assert.equal(details.usage.usedPercent, 25);
    }
    const usage = await driver.usage(storage);
    assert.equal(usage.totalBytes, 1024 * MIB);
  });

  it("hides usage for a mount that does not report quota", async () => {
    const linked = makeStorage({
      email: FAKE_KOOFR_EMAIL,
      applicationPassword: FAKE_KOOFR_APP_PASSWORD,
      baseUrl: server.baseUrl,
      mountId: "m-linked"
    });
    const details = await driver.getDetails(linked);
    assert.equal(details.usage.available, false);
    const usage = await driver.usage(linked);
    assert.equal(usage.totalBytes, null);
  });

  it("retries once after a 429 and honours Retry-After", async () => {
    server.rateLimitNext(1);
    const entries = await driver.list(storage, "/docs");
    assert.ok(entries.length > 0);
  });

  it("reports RATE_LIMITED when the retry is also limited", async () => {
    server.rateLimitNext(2);
    await assert.rejects(driver.list(storage, "/docs"), expectDriverError("RATE_LIMITED"));
  });

  it("computes folder sizes and searches recursively", async () => {
    assert.equal(await driver.folderSize(storage, "/docs"), 11);
    const found = await driver.search(storage, { query: "hello", path: "/" });
    assert.deepEqual(found.map((entry) => entry.path), ["/docs/hello.txt"]);
  });

  it("routes through HTTP_PROXY for plain HTTP targets unless NO_PROXY matches", async () => {
    const target = makeStorage({
      email: FAKE_KOOFR_EMAIL,
      applicationPassword: FAKE_KOOFR_APP_PASSWORD,
      baseUrl: "http://koofr.invalid"
    });
    const before = server.requests.length;
    await withEnv({ HTTP_PROXY: server.baseUrl, NO_PROXY: undefined, no_proxy: undefined }, async () => {
      const result = await driver.init(target);
      assert.equal(result.entryCount, 1);
    });
    assert.ok(server.requests.slice(before).some((line) => line === "GET /api/v2.1/places"));

    await withEnv({ HTTP_PROXY: "http://127.0.0.1:1", NO_PROXY: ".invalid", no_proxy: undefined }, async () => {
      await assert.rejects(driver.init(target), expectDriverError("UNREACHABLE", /koofr\.invalid/));
    });
  });
});
