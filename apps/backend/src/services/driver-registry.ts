import type { StorageConfig } from "@mfm/shared";
import { FilenStorageDriver } from "../drivers/filen-storage-driver.js";
import { LocalStorageDriver } from "../drivers/local-storage-driver.js";
import { RemoteStubDriver } from "../drivers/remote-stub-driver.js";
import { S3StorageDriver } from "../drivers/s3-storage-driver.js";
import type { StorageDriver } from "../drivers/storage-driver.js";

export class DriverRegistry {
  private readonly local = new LocalStorageDriver();
  private readonly s3 = new S3StorageDriver();
  private readonly webdav = new RemoteStubDriver("webdav");
  private readonly sftp = new RemoteStubDriver("sftp");
  private readonly ftp = new RemoteStubDriver("ftp");
  private readonly filen = new FilenStorageDriver();
  private readonly gdrive = new RemoteStubDriver("gdrive");
  private readonly onedrive = new RemoteStubDriver("onedrive");
  private readonly smb = new RemoteStubDriver("smb");

  resolve(storage: StorageConfig): StorageDriver {
    switch (storage.provider) {
      case "local":
        return this.local;
      case "s3":
        return this.s3;
      case "webdav":
        return this.webdav;
      case "sftp":
        return this.sftp;
      case "ftp":
        return this.ftp;
      case "filen":
        return this.filen;
      case "gdrive":
        return this.gdrive;
      case "onedrive":
        return this.onedrive;
      case "smb":
        return this.smb;
      default:
        return this.local;
    }
  }

  getLocalDriver(): LocalStorageDriver {
    return this.local;
  }
}
