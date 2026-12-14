import {
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../config/env.schema.js";
import { ConfigError } from "../error/app-error.js";

/** S3-compatible object storage (Cloudflare R2). Disabled when S3_BUCKET is unset. */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client | undefined;
  private readonly bucket: string | undefined;

  constructor(config: ConfigService<Env, true>, client?: S3Client) {
    this.bucket = config.get("S3_BUCKET", { infer: true });
    if (!this.bucket) {
      this.logger.warn("S3_BUCKET not set: object storage disabled");
      return;
    }
    const accessKeyId = config.get("S3_ACCESS_KEY_ID", { infer: true });
    const secretAccessKey = config.get("S3_SECRET_ACCESS_KEY", { infer: true });
    const endpoint = config.get("S3_ENDPOINT", { infer: true });
    this.client =
      client ??
      new S3Client({
        region: config.get("S3_REGION", { infer: true }),
        forcePathStyle: config.get("S3_FORCE_PATH_STYLE", { infer: true }),
        ...(endpoint ? { endpoint } : {}),
        ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
      });
  }

  get enabled(): boolean {
    return this.client !== undefined;
  }

  async put(key: string, body: Buffer | string, contentType: string): Promise<void> {
    const { client, bucket } = this.require();
    await client.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  async getText(key: string): Promise<string> {
    const { client, bucket } = this.require();
    const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!out.Body) throw new Error(`Empty object: ${key}`);
    return out.Body.transformToString("utf8");
  }

  /** True when the object exists (used to skip re-uploading content-addressed files). */
  async exists(key: string): Promise<boolean> {
    const { client, bucket } = this.require();
    try {
      await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return true;
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (err as { name?: string }).name === "NotFound") return false;
      throw err;
    }
  }

  /** Short-lived read URL for a private object (default 5 minutes). */
  async signedGetUrl(key: string, expiresInSeconds = 300): Promise<string> {
    const { client, bucket } = this.require();
    return this.sign(client, new GetObjectCommand({ Bucket: bucket, Key: key }), expiresInSeconds);
  }

  /** Health probe. Returns "disabled" when storage is not configured. */
  async ping(): Promise<"up" | "down" | "disabled"> {
    if (!this.client || !this.bucket) return "disabled";
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return "up";
    } catch {
      return "down";
    }
  }

  /** Seam for tests (presigning needs real credentials). */
  protected sign(client: S3Client, command: GetObjectCommand, expiresIn: number): Promise<string> {
    return getSignedUrl(client, command, { expiresIn });
  }

  private require(): { client: S3Client; bucket: string } {
    if (!this.client || !this.bucket) throw new ConfigError("Object storage is not configured (S3_BUCKET)");
    return { client: this.client, bucket: this.bucket };
  }
}
