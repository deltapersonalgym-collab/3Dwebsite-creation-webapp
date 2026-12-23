import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  type ListObjectsV2CommandOutput,
} from '@aws-sdk/client-s3';
import { BucketHistory } from './history';
import {
  assertValidFolder,
  assertValidKey,
  type ListedObject,
  type ObjectHead,
  type ObjectStorage,
  type StoredObject,
} from './types';

export interface S3StorageOptions {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
  timeLimits?: Partial<typeof TIME_LIMITS>;
}

/**
 * The SDK waits for ever by default. A store that takes a connection and then says nothing would keep visitors and the
 * worker waiting, so a silent connection ends after 15 seconds, and is tried again (three attempts in all).
 */
const TIME_LIMITS = {
  connectionTimeout: 5_000,
  socketTimeout: 15_000,
  requestTimeout: 120_000,
};

function isNotFound(err: unknown): boolean {
  return (
    err instanceof S3ServiceException &&
    // A missing bucket is a wrong setting, not a missing file
    err.name !== 'NoSuchBucket' &&
    (err.$metadata.httpStatusCode === 404 || err.name === 'NoSuchKey' || err.name === 'NotFound')
  );
}

/** S3互換ストレージ（AWS S3 / Cloudflare R2 / Tigris / MinIO）。 */
export class S3Storage implements ObjectStorage {
  readonly driver = 's3' as const;
  readonly history: BucketHistory;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(opts: S3StorageOptions) {
    this.bucket = opts.bucket;
    this.client = new S3Client({
      region: opts.region,
      endpoint: opts.endpoint || undefined,
      forcePathStyle: opts.forcePathStyle,
      credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
      requestHandler: { ...TIME_LIMITS, ...opts.timeLimits, throwOnRequestTimeout: true },
      // Not every compatible store knows the checksums that the SDK would add to each request by itself
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    this.history = new BucketHistory(this.client, this.bucket);
  }

  async put(key: string, body: Buffer | Uint8Array, contentType: string): Promise<void> {
    assertValidKey(key);
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  async get(key: string): Promise<StoredObject | null> {
    assertValidKey(key);
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const bytes = await res.Body?.transformToByteArray();
      const body = Buffer.from(bytes ?? []);
      return {
        body,
        contentType: res.ContentType ?? 'application/octet-stream',
        size: body.length,
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async head(key: string): Promise<ObjectHead | null> {
    assertValidKey(key);
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return {
        contentType: res.ContentType ?? 'application/octet-stream',
        size: res.ContentLength ?? 0,
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async list(folder: string): Promise<ListedObject[]> {
    assertValidFolder(folder);
    const files: ListedObject[] = [];
    let from: string | undefined;
    do {
      const page: ListObjectsV2CommandOutput = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: folder, ContinuationToken: from }),
      );
      for (const o of page.Contents ?? []) files.push({ key: o.Key!, at: o.LastModified! });
      from = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (from);
    return files;
  }

  async check(): Promise<void> {
    const key = `system/health/${process.pid}-${Date.now()}`;
    const { VersionId } = await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: Buffer.from('ok'),
        ContentType: 'text/plain',
      }),
    );
    const got = await this.get(key);
    // By its version: otherwise a bucket that keeps deleted files would keep the file of every check
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key, VersionId }));
    if (got?.body.toString() !== 'ok') throw new Error('S3の読み書き確認に失敗しました');
  }
}
