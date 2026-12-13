import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { StorageConfig } from "@mfm/shared";
import { AgentStorageDriver } from "../../src/drivers/agent-storage-driver.js";

// Runs against a real fm-agent process. Start one (see agent/README or docs), then:
//   MFM_INTEGRATION=1 MFM_TEST_AGENT_HOST=127.0.0.1 MFM_TEST_AGENT_PORT=7070 \
//   MFM_TEST_AGENT_TOKEN=... MFM_TEST_AGENT_ROOT=/path/to/root npm run test:integration
const host = process.env.MFM_TEST_AGENT_HOST ?? "";
const port = Number(process.env.MFM_TEST_AGENT_PORT ?? 7070);
const token = process.env.MFM_TEST_AGENT_TOKEN ?? "";
const rootPath = process.env.MFM_TEST_AGENT_ROOT ?? "";
const enabled = process.env.MFM_INTEGRATION === "1" && Boolean(host && token && rootPath);

const storage: StorageConfig = {
  id: "agent-integration",
  name: "agent-integration",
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
  options: { host, port, token, rootPath, useTls: false }
};

describe(
  "Agent driver against a running fm-agent",
  { skip: enabled ? false : "set MFM_INTEGRATION=1 and MFM_TEST_AGENT_HOST, MFM_TEST_AGENT_TOKEN, MFM_TEST_AGENT_ROOT" },
  () => {
    const driver = new AgentStorageDriver();
    const folder = `/mfm-itest-${randomUUID().slice(0, 8)}`;

    before(async () => {
      await driver.mkdir(storage, folder);
    });

    after(async () => {
      await driver.remove(storage, folder).catch(() => undefined);
    });

    it("connects, authenticates and lists the configured root", async () => {
      const check = await driver.init(storage);
      assert.equal(typeof check.entryCount, "number");
    });

    it("uploads, lists, downloads and searches a file", async () => {
      await driver.upload(storage, folder, [{ filename: "hello.txt", data: Buffer.from("hello from the app") }]);

      const entries = await driver.list(storage, folder);
      const file = entries.find((entry) => entry.name === "hello.txt");
      assert.equal(file?.type, "file");
      assert.equal(file?.sizeBytes, "hello from the app".length);

      const content = await driver.download(storage, `${folder}/hello.txt`);
      assert.equal(content.toString("utf8"), "hello from the app");

      const found = await driver.search(storage, { query: "hello", path: folder, type: "files" });
      assert.ok(found.some((entry) => entry.name === "hello.txt"));
      assert.equal(await driver.folderSize(storage, folder), "hello from the app".length);
    });

    it("overwrites a file on upload (edit and save)", async () => {
      await driver.upload(storage, folder, [{ filename: "hello.txt", data: Buffer.from("edited") }]);
      const content = await driver.download(storage, `${folder}/hello.txt`);
      assert.equal(content.toString("utf8"), "edited");
    });

    it("copies, refuses to paste over an existing name, and moves", async () => {
      await driver.copy(storage, `${folder}/hello.txt`, `${folder}/copy.txt`);
      assert.equal((await driver.download(storage, `${folder}/copy.txt`)).toString("utf8"), "edited");

      await assert.rejects(driver.copy(storage, `${folder}/hello.txt`, `${folder}/copy.txt`), /already exists/);

      await driver.move(storage, `${folder}/copy.txt`, `${folder}/moved.txt`);
      const names = (await driver.list(storage, folder)).map((entry) => entry.name);
      assert.ok(names.includes("moved.txt"));
      assert.ok(!names.includes("copy.txt"));
    });

    it("creates a subfolder and removes the test folder", async () => {
      await driver.mkdir(storage, `${folder}/nested/deeper`);
      const nested = await driver.list(storage, folder);
      assert.ok(nested.some((entry) => entry.name === "nested" && entry.type === "folder" && entry.sizeBytes === null));

      await driver.remove(storage, folder);
      await assert.rejects(driver.list(storage, folder), /not found|PATH_NOT_FOUND|no such/i);
    });
  }
);
