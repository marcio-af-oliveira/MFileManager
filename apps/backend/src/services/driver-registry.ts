import type { StorageConfig } from "@mfm/shared";
import { AgentStorageDriver } from "../drivers/agent-storage-driver.js";
import { FilenStorageDriver } from "../drivers/filen-storage-driver.js";
import { FtpStorageDriver } from "../drivers/ftp-storage-driver.js";
import { GDriveStorageDriver } from "../drivers/gdrive-storage-driver.js";
import { LocalStorageDriver } from "../drivers/local-storage-driver.js";
import { OneDriveStorageDriver } from "../drivers/onedrive-storage-driver.js";
import { RemoteStubDriver } from "../drivers/remote-stub-driver.js";
import { SftpStorageDriver } from "../drivers/sftp-storage-driver.js";
import { S3StorageDriver } from "../drivers/s3-storage-driver.js";
import { SmbStorageDriver } from "../drivers/smb-storage-driver.js";
import { WebDavStorageDriver } from "../drivers/webdav-storage-driver.js";
import type { StorageDriver } from "../drivers/storage-driver.js";

export class DriverRegistry {
  private readonly local = new LocalStorageDriver();
  private readonly agent = new AgentStorageDriver();
  private readonly s3 = new S3StorageDriver();
  private readonly webdav = new WebDavStorageDriver();
  private readonly sftp = new SftpStorageDriver();
  private readonly ftp = new FtpStorageDriver();
  private readonly filen = new FilenStorageDriver();
  private readonly gdrive = new GDriveStorageDriver();
  private readonly onedrive = new OneDriveStorageDriver();
  private readonly smb = new SmbStorageDriver();

  resolve(storage: StorageConfig): StorageDriver {
    switch (storage.provider) {
      case "local":
        return this.local;
      case "agent":
        return this.agent;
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

  getRuntimeBindings(): Array<{ provider: StorageConfig["provider"]; usesRemoteStub: boolean }> {
    return [
      { provider: "local", usesRemoteStub: false },
      { provider: "agent", usesRemoteStub: this.agent instanceof RemoteStubDriver },
      { provider: "s3", usesRemoteStub: false },
      { provider: "webdav", usesRemoteStub: this.webdav instanceof RemoteStubDriver },
      { provider: "sftp", usesRemoteStub: this.sftp instanceof RemoteStubDriver },
      { provider: "ftp", usesRemoteStub: this.ftp instanceof RemoteStubDriver },
      { provider: "smb", usesRemoteStub: this.smb instanceof RemoteStubDriver },
      { provider: "filen", usesRemoteStub: false },
      { provider: "gdrive", usesRemoteStub: this.gdrive instanceof RemoteStubDriver },
      { provider: "onedrive", usesRemoteStub: this.onedrive instanceof RemoteStubDriver }
    ];
  }
}
