import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { StorageConfig } from "@mfm/shared";
import { AgentStorageDriver } from "../src/drivers/agent-storage-driver.js";
import { DriverError } from "../src/drivers/driver-error.js";
import { FAKE_AGENT_TOKEN, startFakeAgent, type FakeAgent } from "./helpers/fake-agent.js";

const makeStorage = (options: Record<string, unknown>): StorageConfig => ({
  id: "test-agent",
  name: "test-agent",
  provider: "agent",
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

describe("AgentStorageDriver against a fake fm-agent", () => {
  const driver = new AgentStorageDriver();
  let agent: FakeAgent;
  let storage: StorageConfig;

  before(async () => {
    agent = await startFakeAgent();
    storage = makeStorage({
      host: "127.0.0.1",
      port: agent.port,
      token: FAKE_AGENT_TOKEN,
      rootPath: "/srv/data"
    });
  });

  after(async () => {
    await agent.close();
  });

  it("checks the connection and reports the entry count", async () => {
    const check = await driver.init(storage);
    assert.equal(check.entryCount, 2);
    const health = agent.requests.find((request) => request.path === "/v1/health");
    assert.equal(health?.authorization, `Bearer ${FAKE_AGENT_TOKEN}`);
  });

  it("lists entries with storage id and null size for folders", async () => {
    const entries = await driver.list(storage, "/");
    assert.deepEqual(
      entries.map((entry) => [entry.name, entry.type, entry.sizeBytes, entry.storageId]),
      [
        ["a.txt", "file", 5, "test-agent"],
        ["docs", "folder", null, "test-agent"]
      ]
    );
  });

  it("sends the configured root and a normalised path", async () => {
    await driver.list(storage, "docs/../docs");
    const last = agent.requests.at(-1);
    assert.equal(last?.query.get("root"), "/srv/data");
    assert.equal(last?.query.get("path"), "/docs");
  });

  it("rejects a wrong token with AUTH_FAILED", async () => {
    const wrong = makeStorage({ host: "127.0.0.1", port: agent.port, token: "x".repeat(32), rootPath: "/srv/data" });
    await assert.rejects(driver.init(wrong), expectDriverError("AUTH_FAILED"));
  });

  it("reports an unknown root as an invalid configuration", async () => {
    const other = makeStorage({ host: "127.0.0.1", port: agent.port, token: FAKE_AGENT_TOKEN, rootPath: "/other" });
    await assert.rejects(driver.list(other, "/"), (error: unknown) => {
      assert.ok(expectDriverError("INVALID_CONFIG")(error));
      assert.match((error as DriverError).message, /configured roots: \/srv\/data/);
      return true;
    });
  });

  it("maps a forbidden path to PERMISSION_DENIED", async () => {
    await assert.rejects(driver.list(storage, "/secret"), expectDriverError("PERMISSION_DENIED"));
  });

  it("reports an unreachable agent as UNREACHABLE", async () => {
    const closed = await startFakeAgent();
    const port = closed.port;
    await closed.close();
    const unreachable = makeStorage({ host: "127.0.0.1", port, token: FAKE_AGENT_TOKEN, rootPath: "/srv/data" });
    await assert.rejects(driver.init(unreachable), expectDriverError("UNREACHABLE"));
  });

  it("validates connection options before sending anything", async () => {
    const before = agent.requests.length;
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ host: "http://127.0.0.1", port: agent.port, token: FAKE_AGENT_TOKEN, rootPath: "/srv/data" }, /without scheme or path/],
      [{ host: "127.0.0.1", port: agent.port, rootPath: "/srv/data" }, /requires token/],
      [{ host: "127.0.0.1", port: agent.port, token: FAKE_AGENT_TOKEN }, /requires rootPath/],
      [{ host: "127.0.0.1", port: 70000, token: FAKE_AGENT_TOKEN, rootPath: "/srv/data" }, /port/]
    ];
    for (const [options, message] of cases) {
      await assert.rejects(driver.list(makeStorage(options), "/"), (error: unknown) => {
        assert.ok(expectDriverError("INVALID_CONFIG")(error));
        assert.match((error as DriverError).message, message);
        return true;
      });
    }
    assert.equal(agent.requests.length, before, "no request may be sent for invalid options");
  });

  it("uploads and downloads file contents", async () => {
    await driver.upload(storage, "/uploads", [{ filename: "../note.txt", data: Buffer.from("hello agent") }]);
    const written = agent.requests.at(-1);
    assert.equal(written?.method, "PUT");
    assert.equal(written?.query.get("path"), "/uploads/note.txt", "upload must not escape the folder");
    assert.equal(written?.body.toString("utf8"), "hello agent");

    const downloaded = await driver.download(storage, "/uploads/note.txt");
    assert.equal(downloaded.toString("utf8"), "hello agent");
  });

  it("reports a missing file as PATH_NOT_FOUND", async () => {
    await assert.rejects(driver.download(storage, "/absent.txt"), expectDriverError("PATH_NOT_FOUND"));
  });

  it("sends copy and move as JSON with from and to", async () => {
    await driver.copy(storage, "a.txt", "/copies/a.txt");
    const copy = agent.requests.at(-1);
    assert.equal(copy?.method, "POST");
    assert.equal(copy?.path, "/v1/fs/copy");
    assert.deepEqual(JSON.parse(copy?.body.toString("utf8") ?? "{}"), { from: "/a.txt", to: "/copies/a.txt" });

    await driver.move(storage, "/copies/a.txt", "/moved.txt");
    assert.equal(agent.requests.at(-1)?.path, "/v1/fs/move");
  });

  it("surfaces a paste onto an existing name as an error", async () => {
    await assert.rejects(driver.copy(storage, "/a.txt", "/taken"), (error: unknown) => {
      assert.ok(error instanceof DriverError);
      assert.match(error.message, /already exists/);
      return true;
    });
  });

  it("reports usage, mounts, folder size and search results", async () => {
    const details = await driver.getDetails(storage);
    assert.deepEqual(details.usage, { available: true, totalBytes: 100, usedBytes: 40, freeBytes: 60, usedPercent: 40 });

    const usage = await driver.usage(storage);
    assert.equal(usage.usedPercent, 40);

    const mounts = await driver.mounts(storage);
    assert.equal(mounts[0]?.mountPath, "/mnt/usb");
    assert.equal(mounts[0]?.label, "usb");

    assert.equal(await driver.folderSize(storage, "/docs"), 42);

    const found = await driver.search(storage, { query: "a", path: "/", type: "files", limit: 5 });
    assert.equal(found[0]?.name, "a.txt");
  });

  it("returns no results for an empty search without contacting the agent", async () => {
    const before = agent.requests.length;
    assert.deepEqual(await driver.search(storage, { query: "   " }), []);
    assert.equal(agent.requests.length, before);
  });

  it("reports usage as unavailable instead of throwing when the agent cannot answer", async () => {
    const unreachable = makeStorage({ host: "127.0.0.1", port: 1, token: FAKE_AGENT_TOKEN, rootPath: "/srv/data" });
    const details = await driver.getDetails(unreachable);
    assert.equal(details.usage.available, false);
  });
});
