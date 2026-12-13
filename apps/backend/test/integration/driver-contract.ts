import assert from "node:assert/strict";
import { it } from "node:test";
import type { StorageConfig } from "@mfm/shared";
import { DriverError } from "../../src/drivers/driver-error.js";
import type { StorageDriver } from "../../src/drivers/storage-driver.js";

export interface SeededContent {
  // Entries that exist at the storage root before the tests run.
  rootFiles: string[];
  rootFolders: string[];
}

type ConnectableDriver = StorageDriver & { init: NonNullable<StorageDriver["init"]> };

// Shared checks run against every real server. They expect the seed described in docker-compose.test.yml.
export const runDriverContract = (driver: ConnectableDriver, storage: StorageConfig, seeded: SeededContent): void => {
  it("init connects and lists the root with at least the seeded entries", async () => {
    const check = await driver.init(storage);
    assert.ok(
      check.entryCount >= seeded.rootFiles.length + seeded.rootFolders.length,
      `expected at least ${seeded.rootFiles.length + seeded.rootFolders.length} entries, got ${check.entryCount}`
    );
  });

  it("list returns seeded files and folders with correct types, sizes and modified times", async () => {
    const entries = await driver.list(storage, "/");
    for (const name of seeded.rootFolders) {
      const folder = entries.find((entry) => entry.name === name);
      assert.equal(folder?.type, "folder", `${name} should be a folder`);
      assert.equal(folder?.sizeBytes, null);
    }
    for (const name of seeded.rootFiles) {
      const file = entries.find((entry) => entry.name === name);
      assert.equal(file?.type, "file", `${name} should be a file`);
      assert.ok((file?.sizeBytes ?? 0) > 0, `${name} should report a size`);
      assert.ok(file?.modifiedAt, `${name} should report a modified time`);
    }
  });

  it("mkdir, upload, download, rename and remove round-trip", async () => {
    const folder = `/mfm-it-${Date.now()}`;
    const content = Buffer.from(`integration payload ${folder}`);
    try {
      await driver.mkdir(storage, folder);
      await driver.upload(storage, folder, [{ filename: "a b.txt", data: content }]);

      const listed = await driver.list(storage, folder);
      assert.ok(listed.some((entry) => entry.name === "a b.txt"), "uploaded file should be listed");

      const downloaded = await driver.download(storage, `${folder}/a b.txt`);
      assert.equal(downloaded.toString("utf8"), content.toString("utf8"));

      await driver.move(storage, `${folder}/a b.txt`, `${folder}/renamed.txt`);
      const afterRename = await driver.list(storage, folder);
      assert.ok(afterRename.some((entry) => entry.name === "renamed.txt"));
      assert.ok(!afterRename.some((entry) => entry.name === "a b.txt"));
    } finally {
      await driver.remove(storage, folder);
    }

    const root = await driver.list(storage, "/");
    assert.ok(!root.some((entry) => entry.name === folder.slice(1)), "test folder should be removed");
  });

  it("reports AUTH_FAILED with a real message for a wrong password", async () => {
    const wrong: StorageConfig = {
      ...storage,
      options: { ...storage.options, password: "definitely-wrong-password" }
    };
    await assert.rejects(driver.init(wrong), (error: unknown) => {
      assert.ok(error instanceof DriverError, "error should be a DriverError");
      assert.equal(error.code, "AUTH_FAILED");
      assert.ok(error.message.length > 0);
      return true;
    });
  });

  it("reports PATH_NOT_FOUND for a missing root path", async () => {
    const missing: StorageConfig = {
      ...storage,
      options: { ...storage.options, rootPath: `/mfm-missing-${Date.now()}` }
    };
    await assert.rejects(driver.init(missing), (error: unknown) => {
      assert.ok(error instanceof DriverError, "error should be a DriverError");
      assert.equal(error.code, "PATH_NOT_FOUND");
      return true;
    });
  });
};
