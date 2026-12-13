import { posix } from "node:path";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import type { ExternalMount, FileSystemEntry, StorageConfig, StorageUsage } from "@mfm/shared";
import type { SearchOptions, StorageDriver } from "./storage-driver.js";

const unavailableUsage: StorageUsage = {
  totalBytes: null,
  usedBytes: null,
  freeBytes: null,
  usedPercent: null
};

const normalizePath = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) return "/";
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const normalized = withSlash.replace(/\/+$/, "");
  return normalized || "/";
};

const splitPath = (value: string): string[] => normalizePath(value).split("/").filter(Boolean);

const joinPath = (base: string, name: string): string => {
  const normalized = normalizePath(base);
  return normalized === "/" ? `/${name}` : `${normalized}/${name}`;
};

export class S3StorageDriver implements StorageDriver {
  provider = "s3" as const;

  private async streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  private getClient(storage: StorageConfig): S3Client {
    const endpoint = String(storage.options?.endpoint ?? "").trim();
    const region = String(storage.options?.region ?? "us-east-1").trim() || "us-east-1";
    const accessKeyId = String(storage.options?.accessKeyId ?? "").trim();
    const secretAccessKey = String(storage.options?.secretAccessKey ?? "").trim();
    const forcePathStyle = Boolean(storage.options?.forcePathStyle ?? false);

    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new Error("S3 credentials are incomplete");
    }

    return new S3Client({
      endpoint,
      region,
      forcePathStyle,
      credentials: {
        accessKeyId,
        secretAccessKey
      }
    });
  }

  private getBucket(storage: StorageConfig): string {
    const bucket = String(storage.options?.bucket ?? "").trim();
    if (!bucket) {
      throw new Error("S3 bucket is required");
    }
    return bucket;
  }

  private getRootPrefix(storage: StorageConfig): string {
    const raw = String(storage.options?.rootPath ?? "/").trim();
    const normalized = normalizePath(raw);
    if (normalized === "/") {
      return "";
    }
    return normalized.slice(1);
  }

  private toPrefix(storage: StorageConfig, path: string): string {
    const rootPrefix = this.getRootPrefix(storage);
    const segments = splitPath(path);
    const joined = segments.join("/");
    if (!rootPrefix) {
      return joined;
    }
    if (!joined) {
      return rootPrefix;
    }
    return `${rootPrefix}/${joined}`;
  }

  private keyToUiPath(storage: StorageConfig, key: string): string {
    const rootPrefix = this.getRootPrefix(storage);
    let relativeKey = key;
    if (rootPrefix && relativeKey.startsWith(`${rootPrefix}/`)) {
      relativeKey = relativeKey.slice(rootPrefix.length + 1);
    } else if (rootPrefix && relativeKey === rootPrefix) {
      relativeKey = "";
    }

    const normalized = relativeKey.replace(/\/+$/, "");
    return normalized ? `/${normalized}` : "/";
  }

  private async listAllKeys(client: S3Client, bucket: string, prefix: string): Promise<Array<{ key: string; size: number; lastModified?: Date }>> {
    const all: Array<{ key: string; size: number; lastModified?: Date }> = [];
    let continuationToken: string | undefined;

    do {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken
        })
      );
      for (const item of page.Contents ?? []) {
        if (!item.Key) continue;
        all.push({ key: item.Key, size: Number(item.Size ?? 0), lastModified: item.LastModified });
      }
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (continuationToken);

    return all;
  }

  async list(storage: StorageConfig, path: string): Promise<FileSystemEntry[]> {
    const client = this.getClient(storage);
    const bucket = this.getBucket(storage);
    const targetPrefix = this.toPrefix(storage, path);
    const prefix = targetPrefix ? `${targetPrefix.replace(/\/+$/, "")}/` : "";

    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        Delimiter: "/"
      })
    );

    const baseUiPath = normalizePath(path);
    const folders = (page.CommonPrefixes ?? [])
      .map((entry) => entry.Prefix)
      .filter((value): value is string => Boolean(value))
      .map((folderPrefix) => {
        const name = folderPrefix.replace(prefix, "").replace(/\/+$/, "");
        return {
          storageId: storage.id,
          path: joinPath(baseUiPath, name),
          name,
          type: "folder" as const,
          sizeBytes: null,
          modifiedAt: undefined
        };
      });

    const files = (page.Contents ?? [])
      .filter((entry) => entry.Key && entry.Key !== prefix)
      .map((entry) => {
        const key = String(entry.Key);
        const name = key.replace(prefix, "");
        return {
          storageId: storage.id,
          path: joinPath(baseUiPath, name),
          name,
          type: "file" as const,
          sizeBytes: Number(entry.Size ?? 0),
          modifiedAt: entry.LastModified?.toISOString()
        };
      });

    return [...folders, ...files];
  }

  async usage(storage: StorageConfig): Promise<StorageUsage> {
    const client = this.getClient(storage);
    const bucket = this.getBucket(storage);
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    return unavailableUsage;
  }

  async mounts(_storage: StorageConfig): Promise<ExternalMount[]> {
    return [];
  }

  async folderSize(storage: StorageConfig, path: string): Promise<number> {
    const client = this.getClient(storage);
    const bucket = this.getBucket(storage);
    const targetPrefix = this.toPrefix(storage, path);
    const prefix = targetPrefix ? `${targetPrefix.replace(/\/+$/, "")}/` : "";
    const objects = await this.listAllKeys(client, bucket, prefix);
    return objects.reduce((total, item) => total + item.size, 0);
  }

  async search(storage: StorageConfig, options: SearchOptions): Promise<FileSystemEntry[]> {
    const client = this.getClient(storage);
    const bucket = this.getBucket(storage);
    const fromPrefix = this.toPrefix(storage, options.path ?? "/");
    const prefix = fromPrefix ? `${fromPrefix.replace(/\/+$/, "")}/` : "";
    const all = await this.listAllKeys(client, bucket, prefix);
    const needle = options.query.trim().toLowerCase();
    const limit = options.limit ?? 100;
    const type = options.type ?? "all";

    const foldersSeen = new Set<string>();
    const entries: FileSystemEntry[] = [];

    for (const item of all) {
      const uiPath = this.keyToUiPath(storage, item.key);
      const name = posix.basename(uiPath);
      if (type !== "folders" && name.toLowerCase().includes(needle)) {
        entries.push({
          storageId: storage.id,
          path: uiPath,
          name,
          type: "file",
          sizeBytes: item.size,
          modifiedAt: item.lastModified?.toISOString()
        });
        if (entries.length >= limit) {
          break;
        }
      }

      if (type !== "files") {
        const parts = splitPath(uiPath);
        while (parts.length > 1 && entries.length < limit) {
          parts.pop();
          const folderPath = `/${parts.join("/")}`;
          if (!folderPath || foldersSeen.has(folderPath)) {
            continue;
          }
          foldersSeen.add(folderPath);
          const folderName = posix.basename(folderPath);
          if (folderName.toLowerCase().includes(needle)) {
            entries.push({
              storageId: storage.id,
              path: folderPath,
              name: folderName,
              type: "folder",
              sizeBytes: null
            });
          }
        }
      }

      if (entries.length >= limit) {
        break;
      }
    }

    return entries.slice(0, limit);
  }

  async mkdir(storage: StorageConfig, path: string): Promise<void> {
    const client = this.getClient(storage);
    const bucket = this.getBucket(storage);
    const keyBase = this.toPrefix(storage, path).replace(/\/+$/, "");
    const key = keyBase ? `${keyBase}/` : "";
    if (!key) {
      return;
    }

    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: ""
      })
    );
  }

  async copy(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    const client = this.getClient(storage);
    const bucket = this.getBucket(storage);
    const sourceKey = this.toPrefix(storage, sourcePath);
    const destKey = this.toPrefix(storage, destinationPath);

    const sourceFolderPrefix = `${sourceKey.replace(/\/+$/, "")}/`;
    const sourceObjects = await this.listAllKeys(client, bucket, sourceFolderPrefix);

    if (sourceObjects.length > 0) {
      for (const object of sourceObjects) {
        const suffix = object.key.slice(sourceFolderPrefix.length);
        const target = `${destKey.replace(/\/+$/, "")}/${suffix}`;
        await client.send(
          new CopyObjectCommand({
            Bucket: bucket,
            Key: target,
            CopySource: `${bucket}/${object.key}`
          })
        );
      }
      return;
    }

    await client.send(
      new CopyObjectCommand({
        Bucket: bucket,
        Key: destKey,
        CopySource: `${bucket}/${sourceKey}`
      })
    );
  }

  async move(storage: StorageConfig, sourcePath: string, destinationPath: string): Promise<void> {
    await this.copy(storage, sourcePath, destinationPath);
    await this.remove(storage, sourcePath);
  }

  async remove(storage: StorageConfig, path: string): Promise<void> {
    const client = this.getClient(storage);
    const bucket = this.getBucket(storage);
    const key = this.toPrefix(storage, path);

    const folderPrefix = `${key.replace(/\/+$/, "")}/`;
    const folderObjects = await this.listAllKeys(client, bucket, folderPrefix);
    if (folderObjects.length > 0) {
      await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {
            Objects: folderObjects.map((entry) => ({ Key: entry.key })),
            Quiet: true
          }
        })
      );
      return;
    }

    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  async upload(storage: StorageConfig, path: string, files: Array<{ filename: string; data: Buffer }>): Promise<void> {
    const client = this.getClient(storage);
    const bucket = this.getBucket(storage);
    const basePrefix = this.toPrefix(storage, path).replace(/\/+$/, "");

    for (const file of files) {
      const key = basePrefix ? `${basePrefix}/${file.filename}` : file.filename;
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: file.data
        })
      );
    }
  }

  async download(storage: StorageConfig, path: string): Promise<Buffer> {
    const client = this.getClient(storage);
    const bucket = this.getBucket(storage);
    const key = this.toPrefix(storage, path);
    const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!result.Body) {
      throw new Error("S3 download returned empty body");
    }
    return this.streamToBuffer(result.Body as NodeJS.ReadableStream);
  }
}
