import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { StorageConfig } from "@mfm/shared";
import { DriverError } from "../src/drivers/driver-error.js";
import { WebDavStorageDriver, parseMultistatus } from "../src/drivers/webdav-storage-driver.js";
import { startFakeWebDav, type FakeWebDav } from "./helpers/fake-webdav.js";

const makeStorage = (options: Record<string, unknown>): StorageConfig => ({
  id: "test-webdav",
  name: "test-webdav",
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
  options
});

const expectDriverError = (code: DriverError["code"]) => (error: unknown) =>
  error instanceof DriverError && error.code === code;

describe("parseMultistatus", () => {
  it("handles default namespaces, folder detection, URL decoding and base path stripping", () => {
    const xml = `<?xml version="1.0"?>
<multistatus xmlns="DAV:">
  <response>
    <href>/dav/</href>
    <propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat>
  </response>
  <response>
    <href>/dav/Photos%20%2B%20Videos/</href>
    <propstat><prop><resourcetype><collection/></resourcetype><getlastmodified>Mon, 01 Jan 2024 10:00:00 GMT</getlastmodified></prop><status>HTTP/1.1 200 OK</status></propstat>
  </response>
  <response>
    <href>https://example.test/dav/a%20b.txt</href>
    <propstat><prop><resourcetype/><getcontentlength>42</getcontentlength></prop><status>HTTP/1.1 200 OK</status></propstat>
  </response>
</multistatus>`;

    const resources = parseMultistatus(xml, new URL("https://example.test/dav"));

    assert.equal(resources[0]?.path, "/");
    assert.equal(resources[0]?.isCollection, true);
    assert.equal(resources[1]?.path, "/Photos + Videos");
    assert.equal(resources[1]?.name, "Photos + Videos");
    assert.equal(resources[1]?.modifiedAt, "2024-01-01T10:00:00.000Z");
    assert.equal(resources[2]?.path, "/a b.txt");
    assert.equal(resources[2]?.isCollection, false);
    assert.equal(resources[2]?.sizeBytes, 42);
  });

  it("rejects documents that are not multistatus responses", () => {
    assert.throws(() => parseMultistatus("<html></html>", new URL("https://example.test/dav")), expectDriverError("UNKNOWN"));
  });
});

describe("WebDAV driver against an in-process WebDAV server", () => {
  const driver = new WebDavStorageDriver();
  let server: FakeWebDav;
  let storage: StorageConfig;

  before(async () => {
    server = await startFakeWebDav();
    storage = makeStorage({ baseUrl: server.baseUrl, username: "alice", password: "secret" });
  });

  after(async () => {
    await server.close();
  });

  it("lists the root, skips the requested folder itself and detects folders", async () => {
    const entries = await driver.list(storage, "/");
    const names = entries.map((entry) => entry.name).sort();

    assert.deepEqual(names, ["a b.txt", "docs", "hello.txt"]);
    const folder = entries.find((entry) => entry.name === "docs");
    assert.equal(folder?.type, "folder");
    assert.equal(folder?.sizeBytes, null);
    const file = entries.find((entry) => entry.name === "hello.txt");
    assert.equal(file?.type, "file");
    assert.equal(file?.sizeBytes, 11);
    assert.ok(file?.modifiedAt);
  });

  it("lists a subfolder without including the folder itself", async () => {
    const entries = await driver.list(storage, "/docs");
    assert.deepEqual(
      entries.map((entry) => [entry.name, entry.path]),
      [["readme.md", "/docs/readme.md"]]
    );
  });

  it("honours the configured rootPath option", async () => {
    const scoped = makeStorage({ baseUrl: server.baseUrl, username: "alice", password: "secret", rootPath: "/docs" });
    const entries = await driver.list(scoped, "/");
    assert.deepEqual(entries.map((entry) => entry.name), ["readme.md"]);
  });

  it("init connects and returns the root entry count", async () => {
    assert.deepEqual(await driver.init(storage), { entryCount: 3 });
  });

  it("reports AUTH_FAILED for a wrong password", async () => {
    const wrong = makeStorage({ baseUrl: server.baseUrl, username: "alice", password: "wrong" });
    await assert.rejects(driver.init(wrong), expectDriverError("AUTH_FAILED"));
  });

  it("reports PATH_NOT_FOUND for a missing root path", async () => {
    const missing = makeStorage({ baseUrl: server.baseUrl, username: "alice", password: "secret", rootPath: "/missing" });
    await assert.rejects(driver.init(missing), expectDriverError("PATH_NOT_FOUND"));
  });

  it("reports UNREACHABLE when nothing listens on the port", async () => {
    const closed = makeStorage({ baseUrl: "http://127.0.0.1:1/dav", username: "alice", password: "secret" });
    await assert.rejects(driver.init(closed), expectDriverError("UNREACHABLE"));
  });

  it("reports capacity as unavailable when the server sends no quota properties", async () => {
    const details = await driver.getDetails(storage);
    assert.equal(details.usage.available, false);
    if (!details.usage.available) {
      assert.match(details.usage.reason, /quota-available-bytes/);
    }
  });

  it("supports mkdir, upload, download, move and remove", async () => {
    const base = `/it-${Date.now()}`;
    try {
      await driver.mkdir(storage, `${base}/nested/deeper`);
      await driver.upload(storage, `${base}/nested`, [{ filename: "a b+c.txt", data: Buffer.from("payload") }]);

      const listed = await driver.list(storage, `${base}/nested`);
      assert.deepEqual(listed.map((entry) => entry.name).sort(), ["a b+c.txt", "deeper"]);
      assert.equal(listed.find((entry) => entry.name === "deeper")?.type, "folder");

      const content = await driver.download(storage, `${base}/nested/a b+c.txt`);
      assert.equal(content.toString("utf8"), "payload");

      await driver.move(storage, `${base}/nested/a b+c.txt`, `${base}/nested/renamed.txt`);
      const afterRename = await driver.list(storage, `${base}/nested`);
      assert.ok(afterRename.some((entry) => entry.name === "renamed.txt"));
      assert.ok(!afterRename.some((entry) => entry.name === "a b+c.txt"));
    } finally {
      await driver.remove(storage, base);
    }

    const root = await driver.list(storage, "/");
    assert.ok(!root.some((entry) => entry.name === base.slice(1)));
  });

  it("reports PATH_NOT_FOUND when downloading a missing file", async () => {
    await assert.rejects(driver.download(storage, "/does-not-exist.bin"), expectDriverError("PATH_NOT_FOUND"));
  });
});

describe("WebDAV driver quota reporting", () => {
  it("uses quota-available-bytes and quota-used-bytes when the server provides them", async () => {
    const server = await startFakeWebDav({ quota: true });
    try {
      const driver = new WebDavStorageDriver();
      const storage = makeStorage({ baseUrl: server.baseUrl, username: "alice", password: "secret" });
      const details = await driver.getDetails(storage);
      assert.deepEqual(details.usage, {
        available: true,
        totalBytes: 1000,
        usedBytes: 300,
        freeBytes: 700,
        usedPercent: 30
      });
    } finally {
      await server.close();
    }
  });
});
