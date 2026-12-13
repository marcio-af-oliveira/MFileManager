import type { DriverMetadata } from "@mfm/shared";

const readWriteCaps = {
  canRead: true,
  canWrite: true,
  canCopyNative: true,
  canMoveNative: true,
  supportsRange: true,
  supportsThumbnail: false,
  supportsOfflineDownload: false,
  supportsUsage: true
} as const;

export const DRIVER_METADATA: DriverMetadata[] = [
  {
    provider: "local",
    displayName: "Local",
    description: "Local filesystem path mounted in the container",
    icon: "storage",
    capabilities: { ...readWriteCaps, supportsThumbnail: true },
    fields: [
      { key: "rootPath", label: "Root path", type: "text", required: true, defaultValue: "/", placeholder: "/mnt/data" },
      {
        key: "mountRoots",
        label: "Mount roots",
        type: "text",
        required: false,
        defaultValue: "/mnt,/media,/volumes",
        helpText: "Comma-separated paths used for external mount discovery"
      }
    ]
  },
  {
    provider: "s3",
    displayName: "S3 Compatible",
    description: "AWS S3, MinIO, R2, Backblaze compatible endpoint",
    icon: "cloud",
    capabilities: {
      canRead: true,
      canWrite: true,
      canCopyNative: false,
      canMoveNative: false,
      supportsRange: true,
      supportsThumbnail: false,
      supportsOfflineDownload: false,
      supportsUsage: false
    },
    fields: [
      { key: "endpoint", label: "Endpoint", type: "text", required: true, placeholder: "https://s3.amazonaws.com" },
      { key: "region", label: "Region", type: "text", required: true, defaultValue: "us-east-1" },
      { key: "bucket", label: "Bucket", type: "text", required: true },
      { key: "accessKeyId", label: "Access key", type: "text", required: true },
      { key: "secretAccessKey", label: "Secret key", type: "password", required: true },
      { key: "forcePathStyle", label: "Force path-style", type: "boolean", required: false, defaultValue: false }
    ]
  },
  {
    provider: "webdav",
    displayName: "WebDAV",
    description: "WebDAV endpoint with username/password auth",
    icon: "globe",
    capabilities: {
      canRead: true,
      canWrite: true,
      canCopyNative: false,
      canMoveNative: false,
      supportsRange: true,
      supportsThumbnail: false,
      supportsOfflineDownload: false,
      supportsUsage: false
    },
    fields: [
      { key: "baseUrl", label: "Base URL", type: "text", required: true, placeholder: "https://dav.example.com/remote.php/dav/files/user" },
      { key: "username", label: "Username", type: "text", required: true },
      { key: "password", label: "Password", type: "password", required: true }
    ]
  },
  {
    provider: "sftp",
    displayName: "SFTP",
    description: "SFTP storage connector",
    icon: "terminal",
    capabilities: { ...readWriteCaps, supportsUsage: false },
    fields: []
  },
  {
    provider: "ftp",
    displayName: "FTP",
    description: "FTP storage connector",
    icon: "terminal",
    capabilities: { ...readWriteCaps, supportsUsage: false },
    fields: []
  },
  {
    provider: "smb",
    displayName: "SMB",
    description: "SMB/CIFS share connector",
    icon: "network",
    capabilities: { ...readWriteCaps, supportsUsage: false },
    fields: []
  },
  {
    provider: "filen",
    displayName: "Filen",
    description: "Filen cloud storage connector",
    icon: "cloud",
    capabilities: {
      canRead: true,
      canWrite: true,
      canCopyNative: false,
      canMoveNative: false,
      supportsRange: false,
      supportsThumbnail: false,
      supportsOfflineDownload: false,
      supportsUsage: false
    },
    fields: [
      { key: "email", label: "Email", type: "text", required: true },
      { key: "password", label: "Password", type: "password", required: true },
      {
        key: "twoFactorCode",
        label: "2FA code",
        type: "text",
        required: false,
        helpText: "Optional one-time code when 2FA is enabled"
      }
    ]
  },
  {
    provider: "gdrive",
    displayName: "Google Drive",
    description: "Scaffolded connector (not fully implemented)",
    icon: "cloud",
    capabilities: { ...readWriteCaps, supportsUsage: false },
    fields: []
  },
  {
    provider: "onedrive",
    displayName: "OneDrive / SharePoint",
    description: "Scaffolded connector (not fully implemented)",
    icon: "cloud",
    capabilities: { ...readWriteCaps, supportsUsage: false },
    fields: []
  }
];
