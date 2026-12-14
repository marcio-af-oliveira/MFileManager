import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_EXTERNAL_ROOTS,
  buildDriveList,
  isStorageMountCandidate,
  isWithinMount,
  parseProcMounts,
  pickSystemMount,
  type DriveCandidate
} from "../src/utils/drives.js";

const candidate = (mountPath: string, identity: string, label = mountPath): DriveCandidate => ({
  mountPath,
  identity,
  label,
  totalBytes: 1000,
  usedBytes: 400,
  freeBytes: 600
});

const system = candidate("/", "dev:1", "System");

test("root paths that differ only in slashes are one entry", () => {
  const drives = buildDriveList({
    system,
    candidates: [candidate("//", "dev:1"), candidate("/", "dev:1")],
    externalRoots: DEFAULT_EXTERNAL_ROOTS
  });
  assert.equal(drives.length, 1);
  assert.equal(drives[0].isSystem, true);
  assert.equal(drives[0].mountPath, "/");
});

test("a bind mount of the system filesystem is merged into the system drive", () => {
  const drives = buildDriveList({
    system,
    candidates: [candidate("/mnt/bind", "dev:1")],
    externalRoots: DEFAULT_EXTERNAL_ROOTS
  });
  assert.deepEqual(
    drives.map((drive) => drive.mountPath),
    ["/"]
  );
});

test("a storage root inside a larger mount uses the mount that holds it, and the outer disk is not repeated", () => {
  const entries = parseProcMounts(
    ["/dev/sda1 / ext4 rw 0 0", "/dev/sdb1 /mnt/data ext4 rw 0 0"].join("\n")
  );
  const systemMount = pickSystemMount("/mnt/data/share", entries);
  assert.equal(systemMount?.mountPath, "/mnt/data");

  const drives = buildDriveList({
    system: candidate("/mnt/data", "dev:2", "data"),
    candidates: [candidate("/", "dev:1")],
    externalRoots: DEFAULT_EXTERNAL_ROOTS
  });
  assert.equal(drives.length, 1);
  assert.equal(drives[0].isSystem, true);
});

test("a manual alias of the system filesystem never appears as a second drive", () => {
  const drives = buildDriveList({
    system,
    candidates: [candidate("/mnt/alias", "dev:1")],
    externalRoots: DEFAULT_EXTERNAL_ROOTS
  });
  assert.equal(drives.length, 1);
  assert.equal(drives[0].isSystem, true);
});

test("two real drives under the external roots are listed as external, after the system drive", () => {
  const drives = buildDriveList({
    system,
    candidates: [candidate("/mnt/usb", "dev:3"), candidate("/media/backup", "dev:4")],
    externalRoots: DEFAULT_EXTERNAL_ROOTS
  });
  assert.equal(drives.length, 3);
  assert.equal(drives[0].isSystem, true);
  assert.deepEqual(
    drives
      .slice(1)
      .map((drive) => [drive.mountPath, drive.isSystem, drive.isSubMount])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
    [
      ["/media/backup", false, false],
      ["/mnt/usb", false, false]
    ]
  );
});

test("sub-mounts under the system drive are kept apart from external drives", () => {
  const drives = buildDriveList({
    system,
    candidates: [candidate("/boot", "dev:5"), candidate("/mnt/usb", "dev:3")],
    externalRoots: DEFAULT_EXTERNAL_ROOTS
  });
  const boot = drives.find((drive) => drive.mountPath === "/boot");
  const usb = drives.find((drive) => drive.mountPath === "/mnt/usb");
  assert.equal(boot?.isSubMount, true);
  assert.equal(boot?.isSystem, false);
  assert.equal(usb?.isSubMount, false);
});

test("external roots match on path segments only", () => {
  assert.equal(isWithinMount("/mntx/disk", "/mnt"), false);
  assert.equal(isWithinMount("/mnt/disk", "/mnt"), true);
  assert.equal(isWithinMount("/anything", "/"), true);
});

test("pseudo and container-internal mounts are excluded", () => {
  const entries = parseProcMounts(
    [
      "proc /proc proc rw 0 0",
      "sysfs /sys sysfs rw 0 0",
      "tmpfs /dev/shm tmpfs rw 0 0",
      "/dev/sda2 /run/media/marcio/USB ext4 rw 0 0",
      "overlay /var/lib/docker overlay rw 0 0"
    ].join("\n")
  );
  const kept = entries.filter(isStorageMountCandidate).map((entry) => entry.mountPath);
  assert.deepEqual(kept, ["/run/media/marcio/USB"]);
});

test("octal escapes in /proc/mounts are decoded", () => {
  const [entry] = parseProcMounts("/dev/sdb1 /media/marcio/USB\\040DRIVE vfat rw 0 0");
  assert.equal(entry.mountPath, "/media/marcio/USB DRIVE");
});

test("systems without a system drive list only external drives", () => {
  const drives = buildDriveList({
    system: null,
    candidates: [candidate("/boot", "dev:5"), candidate("/mnt/usb", "dev:3")],
    externalRoots: DEFAULT_EXTERNAL_ROOTS
  });
  assert.deepEqual(
    drives.map((drive) => drive.mountPath),
    ["/mnt/usb"]
  );
});
