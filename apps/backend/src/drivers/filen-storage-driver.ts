import { createHash } from "node:crypto";
import { posix } from "node:path";
import { FilenSDK } from "@filen/sdk";
import type { ExternalMount, FileSystemEntry, StorageConfig, StorageDetails, StorageUsage } from "@mfm/shared";
import { DriverError, classifyNodeError, describeError, toDriverError } from "./driver-error.js";
import type { SearchOptions, StorageDriver } from "./storage-driver.js";

const FILEN_API_HOST = "gateway.filen.io";
const SEARCH_FOLDER_LIMIT = 500;
const DEFAULT_SEARCH_LIMIT = 200;
const NETWORK_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "EPIPE"]);

type FilenSdk = FilenSDK;
type SdkFactory = () => FilenSdk;

interface FilenConfig {
  email: string;
  password: string;
  twoFactorCode: string | undefined;
  rootFolder: string;
}

const asText = (value: unknown): string => String(value ?? "").trim();

const normalizeRemote = (value: string): string => posix.normalize(`/${value.trim()}`).replace(/\/+$/, "") || "/";

const joinUiPath = (base: string, name: string): string => (base === "/" ? `/${name}` : `${base}/${name}`);

const errorCodeOf = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
};

// Maps SDK failures to DriverError. Login failures are mapped with more context than later operations.
export const mapFilenError = (error: unknown, phase: "login" | "operation", twoFactorSupplied: boolean): DriverError => {
  if (error instanceof DriverError) {
    return error;
  }

  const message = describeError(error);
  const code = errorCodeOf(error);

  if (code === "ENOENT" || (error as { name?: unknown } | null)?.name === "ENOENT") {
    return new DriverError("PATH_NOT_FOUND", `Filen path not found: ${message}`);
  }
  if ((code !== undefined && NETWORK_CODES.has(code)) || /timed out/i.test(message)) {
    return new DriverError(
      "UNREACHABLE",
      `Cannot reach Filen (${FILEN_API_HOST}, ${code ?? "timeout"}). Check network access and proxy settings.`
    );
  }

  const tlsError = classifyNodeError(error);
  if (tlsError?.code === "TLS_ERROR") {
    return tlsError;
  }

  if (/rate.?limit|too many requests|\b429\b/i.test(message)) {
    return new DriverError("RATE_LIMITED", "Filen rate limit reached. Wait a few minutes and try again.");
  }

  if (phase === "login") {
    if (/2fa|two.?factor/i.test(message)) {
      return twoFactorSupplied
        ? new DriverError("AUTH_FAILED", "Filen rejected the two-factor code. Enter a current code.")
        : new DriverError("TWO_FACTOR_REQUIRED", "Two-factor code required. This account has 2FA enabled.");
    }
    return new DriverError("AUTH_FAILED", `Filen login failed: ${message}`);
  }

  return toDriverError(error);
};

export class FilenStorageDriver implements StorageDriver {
  readonly provider = "filen" as const;
  // Logged-in SDK instances keyed by storage id and credentials. Session persistence across restarts is not implemented.
  private readonly sessions = new Map<string, Promise<FilenSdk>>();

  constructor(private readonly createSdk: SdkFactory = () => new FilenSDK({ connectToSocket: false })) {}

  private getConfig(storage: StorageConfig): FilenConfig {
    const email = asText(storage.options?.email);
    const password = String(storage.options?.password ?? "");

    if (!email || !password) {
      throw new DriverError("INVALID_CONFIG", "Filen requires email and password");
    }

    const twoFactorCode = asText(storage.options?.twoFactorCode);
    return {
      email,
      password,
      twoFactorCode: twoFactorCode || undefined,
      rootFolder: normalizeRemote(asText(storage.options?.rootFolder) || "/")
    };
  }

  private sessionKey(storage: StorageConfig, config: FilenConfig): string {
    const passwordDigest = createHash("sha256").update(config.password).digest("hex");
    return `${storage.id}\u0000${config.email}\u0000${passwordDigest}`;
  }

  private async login(config: FilenConfig): Promise<FilenSdk> {
    const sdk = this.createSdk();
    try {
      await sdk.login({ email: config.email, password: config.password, twoFactorCode: config.twoFactorCode });
      return sdk;
    } catch (error) {
      throw mapFilenError(error, "login", config.twoFactorCode !== undefined);
    }
  }

  private sdkFor(key: string, config: FilenConfig): Promise<FilenSdk> {
    const existing = this.sessions.get(key);
    if (existing) {
      return existing;
    }

    const pending = this.login(config);
    this.sessions.set(key, pending);
    pending.catch(() => this.sessions.delete(key));
    return pending;
  }

  private async run<T>(storage: StorageConfig, operation: (sdk: FilenSdk, config: FilenConfig) => Promise<T>): Promise<T> {
    const config = this.getConfig(storage);
    const key = this.sessionKey(storage, config);
    const sdk = await this.sdkFor(key, config);
    try {
      return await operation(sdk, config);
    } catch (error) {
      const mapped = mapFilenError(error, "operation", false);
      if (mapped.code === "AUTH_FAILED") {
        this.sessions.delete(key);
      }
      throw mapped;
    }
  }

  private toRemote(config: FilenConfig, uiPath: string): string {
    const requested = normalizeRemote(uiPath);
    return config.rootFolder === "/" ? requested : normalizeRemote(posix.join(config.rootFolder, requested));
  }

  private async directoryUuid(sdk: FilenSdk, remotePath: string): Promise<string> {
    if (remotePath === "/") {
      return sdk.user().baseFolder();
    }
    const uuid = await sdk.fs().pathToItemUUID({ path: remotePath, type: "directory" });
    if (!uuid) {
      throw new DriverError("PATH_NOT_FOUND", `Filen folder not found: ${remotePath}`);
    }
    return uuid;
  }

  private async accountUsage(sdk: FilenSdk): Promise<Extract<StorageDetails["usage"], { available: true }>> {
    const info = await sdk.user().info();
    const totalBytes = info.maxStorage;
    const usedBytes = info.storageUsed;
    return {
      available: true,
      totalBytes,
      usedBytes,
      freeBytes: Math.max(0, totalBytes - usedBytes),
      usedPercent: totalBytes > 0 ? (usedBytes / totalBytes) * 100 : 0
    };
  }

  async init(storage: StorageConfig): Promise<{ entryCount: number }> {
    const entries = await this.list(storage, "/");
    return { entryCount: entries.length };
  }

  async getDetails(storage: StorageConfig): Promise<StorageDetails> {
    const usage = await this.run(storage, (sdk) => this.accountUsage(sdk));
    return { usage };
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    return this.run(storage, async (sdk, config) => {
      const uuid = await this.directoryUuid(sdk, this.toRemote(config, path));
      const items = await sdk.cloud().listDirectory({ uuid });
      return items.map((item) => this.toEntry(storage.id, joinUiPath(normalizeRemote(path), item.name), item));
    });
  }

  private toEntry(
    storageId: string,
    path: string,
    item: { name: string; type: "file" | "directory"; size?: number; lastModified: number }
  ): FileSystemEntry {
    const modified = Number.isFinite(item.lastModified) ? new Date(item.lastModified).toISOString() : undefined;
    return {
      storageId,
      path,
      name: item.name,
      type: item.type === "directory" ? "folder" : "file",
      sizeBytes: item.type === "directory" ? null : (item.size ?? 0),
      modifiedAt: modified
    };
  }

  async usage(storage: StorageConfig): Promise<StorageUsage> {
    const usage = await this.run(storage, (sdk) => this.accountUsage(sdk));
    return {
      totalBytes: usage.totalBytes,
      usedBytes: usage.usedBytes,
      freeBytes: usage.freeBytes,
      usedPercent: usage.usedPercent
    };
  }

  async mounts(_storage: StorageConfig): Promise<ExternalMount[]> {
    return [];
  }

  async folderSize(storage: StorageConfig, path: string): Promise<number> {
    return this.run(storage, async (sdk, config) => {
      const uuid = await this.directoryUuid(sdk, this.toRemote(config, path));
      const { size } = await sdk.cloud().directorySize({ uuid });
      return size;
    });
  }

  // Breadth-first walk from `options.path`. Bounded by SEARCH_FOLDER_LIMIT folders and `limit` results.
  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    const query = options.query.trim().toLowerCase();
    const limit = options.limit ?? DEFAULT_SEARCH_LIMIT;
    const type = options.type ?? "all";
    const startPath = normalizeRemote(options.path ?? "/");

    return this.run(storage, async (sdk, config) => {
      const results: FileSystemEntry[] = [];
      const queue: Array<{ uuid: string; path: string }> = [
        { uuid: await this.directoryUuid(sdk, this.toRemote(config, startPath)), path: startPath }
      ];
      let foldersVisited = 0;

      while (queue.length > 0 && results.length < limit && foldersVisited < SEARCH_FOLDER_LIMIT) {
        const folder = queue.shift() as { uuid: string; path: string };
        foldersVisited += 1;
        const items = await sdk.cloud().listDirectory({ uuid: folder.uuid });

        for (const item of items) {
          const entry = this.toEntry(storage.id, joinUiPath(folder.path, item.name), item);
          const typeMatches = type === "all" || (type === "files" && entry.type === "file") || (type === "folders" && entry.type === "folder");
          if (typeMatches && entry.name.toLowerCase().includes(query)) {
            results.push(entry);
            if (results.length >= limit) break;
          }
          if (item.type === "directory") {
            queue.push({ uuid: item.uuid, path: entry.path });
          }
        }
      }

      return results;
    });
  }

  async mkdir(storage: StorageConfig, path: string): Promise<void> {
    await this.run(storage, (sdk, config) => sdk.fs().mkdir({ path: this.toRemote(config, path) }));
  }

  // Only files are copied. Folder copy is not implemented.
  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.run(storage, async (sdk, config) => {
      const source = this.toRemote(config, sourcePath);
      const stat = await sdk.fs().stat({ path: source });
      if (stat.type === "directory") {
        throw new DriverError("UNKNOWN", "Copying folders on Filen is not supported yet");
      }
      const content = await sdk.fs().readFile({ path: source });
      await sdk.fs().writeFile({ path: this.toRemote(config, destinationPath), content });
    });
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.run(storage, (sdk, config) =>
      sdk.fs().rename({ from: this.toRemote(config, sourcePath), to: this.toRemote(config, destinationPath) })
    );
  }

  // Moves the item to Filen trash. Permanent deletion is not exposed.
  async remove(storage: StorageConfig, path: string): Promise<void> {
    await this.run(storage, (sdk, config) => sdk.fs().rm({ path: this.toRemote(config, path), permanent: false }));
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    await this.run(storage, async (sdk, config) => {
      const directory = this.toRemote(config, path);
      for (const file of files) {
        await sdk.fs().writeFile({ path: posix.join(directory, file.filename), content: file.data });
      }
    });
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    return this.run(storage, (sdk, config) => sdk.fs().readFile({ path: this.toRemote(config, path) }));
  }
}
