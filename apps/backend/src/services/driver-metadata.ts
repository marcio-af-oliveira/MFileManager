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
    implemented: true,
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
    provider: "agent",
    displayName: "Agent",
    description: "Drives and folders on a server running the fm-agent service",
    icon: "server",
    implemented: true,
    capabilities: { ...readWriteCaps, supportsThumbnail: false },
    fields: [
      { key: "host", label: "Host", type: "text", required: true, placeholder: "192.168.1.20" },
      { key: "port", label: "Port", type: "number", required: false, defaultValue: 7070 },
      {
        key: "token",
        label: "Agent token",
        type: "password",
        required: true,
        helpText: "The token set in the agent's config.yaml"
      },
      {
        key: "useTls",
        label: "Use HTTPS",
        type: "boolean",
        required: false,
        defaultValue: false,
        helpText: "Requires tls cert and key on the agent and a certificate the app trusts"
      },
      {
        key: "rootPath",
        label: "Agent root path",
        type: "text",
        required: true,
        placeholder: "/srv/data",
        helpText: "A root configured on the agent. Use / only if the agent is configured with /"
      }
    ]
  },
  {
    provider: "s3",
    displayName: "S3 Compatible",
    description: "AWS S3, MinIO, R2, Backblaze compatible endpoint",
    icon: "cloud",
    implemented: true,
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
    implemented: true,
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
      { key: "password", label: "Password", type: "password", required: true },
      { key: "rootPath", label: "Remote root path", type: "text", required: false, defaultValue: "/", placeholder: "/" },
      {
        key: "allowInsecureTls",
        label: "Allow insecure TLS",
        type: "boolean",
        required: false,
        defaultValue: false,
        helpText: "Accept self-signed or otherwise untrusted HTTPS certificates"
      }
    ]
  },
  {
    provider: "sftp",
    displayName: "SFTP",
    description: "SFTP storage connector",
    icon: "terminal",
    implemented: true,
    capabilities: { ...readWriteCaps, supportsUsage: false },
    fields: [
      { key: "host", label: "Host", type: "text", required: true, placeholder: "sftp.example.com" },
      { key: "port", label: "Port", type: "number", required: false, defaultValue: 22 },
      { key: "username", label: "Username", type: "text", required: true },
      { key: "password", label: "Password", type: "password", required: false },
      {
        key: "privateKey",
        label: "Private key",
        type: "password",
        required: false,
        helpText: "PEM private key text. Use password or private key."
      },
      { key: "passphrase", label: "Key passphrase", type: "password", required: false },
      { key: "rootPath", label: "Remote root path", type: "text", required: true, defaultValue: "/", placeholder: "/" }
    ]
  },
  {
    provider: "ftp",
    displayName: "FTP",
    description: "FTP storage connector",
    icon: "terminal",
    implemented: true,
    capabilities: { ...readWriteCaps, supportsUsage: false },
    fields: [
      { key: "host", label: "Host", type: "text", required: true, placeholder: "ftp.example.com" },
      { key: "port", label: "Port", type: "number", required: false, defaultValue: 21 },
      { key: "username", label: "Username", type: "text", required: true },
      { key: "password", label: "Password", type: "password", required: true },
      { key: "secure", label: "Use FTPS", type: "boolean", required: false, defaultValue: false },
      { key: "rootPath", label: "Remote root path", type: "text", required: true, defaultValue: "/", placeholder: "/" }
    ]
  },
  {
    provider: "smb",
    displayName: "SMB",
    description: "SMB/CIFS share connector",
    icon: "network",
    implemented: true,
    capabilities: { ...readWriteCaps, supportsUsage: false },
    fields: [
      { key: "host", label: "Host", type: "text", required: true, placeholder: "nas.local" },
      { key: "share", label: "Share", type: "text", required: true, placeholder: "shared" },
      { key: "username", label: "Username", type: "text", required: true },
      { key: "password", label: "Password", type: "password", required: true },
      { key: "domain", label: "Domain (optional)", type: "text", required: false, placeholder: "WORKGROUP" },
      { key: "rootPath", label: "Share path", type: "text", required: true, defaultValue: "/", placeholder: "/" }
    ]
  },
  {
    provider: "filen",
    displayName: "Filen",
    description: "Filen cloud storage connector",
    icon: "cloud",
    implemented: true,
    capabilities: {
      canRead: true,
      canWrite: true,
      canCopyNative: false,
      canMoveNative: false,
      supportsRange: false,
      supportsThumbnail: false,
      supportsOfflineDownload: false,
      supportsUsage: true
    },
    fields: [
      { key: "email", label: "Email", type: "text", required: true },
      { key: "password", label: "Password", type: "password", required: true },
      {
        key: "twoFactorCode",
        label: "2FA code",
        type: "text",
        required: false,
        helpText: "Only needed when 2FA is enabled. Enter the current one-time code."
      },
      {
        key: "rootFolder",
        label: "Root folder",
        type: "text",
        required: false,
        defaultValue: "/",
        placeholder: "/",
        helpText: "Folder inside your Filen drive used as the root"
      }
    ]
  },
  {
    provider: "koofr",
    displayName: "Koofr",
    description: "Koofr account over the REST API, with real usage reporting",
    icon: "cloud",
    implemented: true,
    capabilities: {
      canRead: true,
      canWrite: true,
      canCopyNative: true,
      canMoveNative: true,
      supportsRange: false,
      supportsThumbnail: false,
      supportsOfflineDownload: false,
      supportsUsage: true
    },
    fields: [
      { key: "email", label: "Koofr email", type: "text", required: true },
      {
        key: "applicationPassword",
        label: "Application password",
        type: "password",
        required: true,
        helpText: "Create this in Koofr preferences under Passwords. It is not your account password."
      },
      {
        key: "baseUrl",
        label: "Service URL",
        type: "text",
        required: false,
        defaultValue: "https://app.koofr.net",
        placeholder: "https://app.koofr.net",
        helpText: "Change only for Koofr-compatible services such as Digi Storage"
      },
      {
        key: "mountId",
        label: "Mount",
        type: "select",
        required: false,
        defaultValue: "",
        helpText: "Filled after Test connection. Leave empty to use Primary storage."
      },
      {
        key: "rootFolder",
        label: "Root folder",
        type: "text",
        required: false,
        defaultValue: "/",
        placeholder: "/",
        helpText: "Folder inside the mount used as the root"
      }
    ]
  },
  {
    provider: "gdrive",
    displayName: "Google Drive",
    description: "Google Drive connector (hidden until integration tests pass)",
    icon: "cloud",
    implemented: false,
    capabilities: { ...readWriteCaps, supportsUsage: false },
    fields: [
      { key: "clientId", label: "OAuth client ID", type: "text", required: true },
      { key: "clientSecret", label: "OAuth client secret", type: "password", required: true },
      { key: "refreshToken", label: "Refresh token", type: "password", required: true },
      {
        key: "rootFolderId",
        label: "Root folder ID",
        type: "text",
        required: true,
        defaultValue: "root",
        helpText: "Use 'root' for My Drive root or provide a specific folder ID"
      }
    ]
  },
  {
    provider: "onedrive",
    displayName: "OneDrive / SharePoint",
    description: "OneDrive connector (hidden until integration tests pass)",
    icon: "cloud",
    implemented: false,
    capabilities: { ...readWriteCaps, supportsUsage: false },
    fields: [
      { key: "tenantId", label: "Tenant ID", type: "text", required: true },
      { key: "clientId", label: "OAuth client ID", type: "text", required: true },
      { key: "clientSecret", label: "OAuth client secret", type: "password", required: true },
      { key: "refreshToken", label: "Refresh token", type: "password", required: true },
      {
        key: "driveId",
        label: "Drive ID",
        type: "text",
        required: true,
        helpText: "Use 'me' for personal OneDrive or provide a SharePoint drive ID"
      },
      {
        key: "rootPath",
        label: "Root path",
        type: "text",
        required: true,
        defaultValue: "/",
        helpText: "Path inside the selected drive"
      }
    ]
  }
];
