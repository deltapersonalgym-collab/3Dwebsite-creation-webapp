import {
  DeleteObjectCommand,
  GetBucketVersioningCommand,
  ListObjectVersionsCommand,
  S3ServiceException,
  type ListObjectVersionsCommandOutput,
  type S3Client,
} from '@aws-sdk/client-s3';

/**
 * How long a deleted file can be brought back. The nightly cleanup forgets the older ones, one day before the 30 days
 * after which the privacy policy promises that deleted data is gone from the backups too.
 */
export const DELETED_FILES_DAYS = 29;

/** What a bucket with versions keeps: a file that is deleted or replaced can be brought back for a while */
export interface StorageHistory {
  /** Whether the bucket keeps versions at all */
  isKept(): Promise<boolean>;
  /** Removes for good what was deleted or replaced before `before`. Returns the number of versions */
  forget(before: Date, signal?: AbortSignal): Promise<number>;
  /** The files that were deleted at `since` or later. With `apply` they come back */
  deletedSince(since: Date, opts?: { apply?: boolean; signal?: AbortSignal }): Promise<string[]>;
}

/** One version of a file. A deletion is one too: a marker without content */
interface Version {
  key: string;
  id: string;
  at: Date;
  latest: boolean;
  deletion: boolean;
}

const PARALLEL = 16;

export class BucketHistory implements StorageHistory {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
  ) {}

  async isKept(): Promise<boolean> {
    try {
      const { Status } = await this.client.send(
        new GetBucketVersioningCommand({ Bucket: this.bucket }),
      );
      return Status === 'Enabled';
    } catch (err) {
      // A store without versions does not know the question
      if (err instanceof S3ServiceException && [400, 405, 501].includes(status(err))) return false;
      throw err;
    }
  }

  async forget(before: Date, signal?: AbortSignal): Promise<number> {
    let removed = 0;
    await this.eachFile(signal, async ([latest, ...older]) => {
      // A version stopped being the file when the next one came
      const gone = older.filter((_, i) => (older[i - 1] ?? latest!).at < before);
      for (const version of gone) await this.remove(version);
      removed += gone.length;
      // Last, because a file without its deletion is there again
      if (latest!.deletion && latest!.at < before) {
        await this.remove(latest!);
        removed += 1;
      }
    });
    return removed;
  }

  async deletedSince(
    since: Date,
    { apply = false, signal }: { apply?: boolean; signal?: AbortSignal } = {},
  ): Promise<string[]> {
    const keys: string[] = [];
    await this.eachFile(signal, async (versions) => {
      const content = versions.findIndex((v) => !v.deletion);
      // Deleting a deleted file adds another marker. The oldest one tells when it went
      const deletions = versions.slice(0, content < 0 ? 0 : content);
      if (deletions.length === 0 || deletions.at(-1)!.at < since) return;
      keys.push(versions[0]!.key);
      if (apply) for (const deletion of deletions) await this.remove(deletion);
    });
    return keys.sort();
  }

  private async remove({ key, id }: Version) {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key, VersionId: id }),
    );
  }

  /** Calls `work` for every file with all its versions, the newest first. Several at a time */
  private async eachFile(
    signal: AbortSignal | undefined,
    work: (versions: Version[]) => Promise<void>,
  ) {
    const running = new Set<Promise<void>>();
    let failed: { reason: unknown } | undefined;
    const start = async (versions: Version[]) => {
      signal?.throwIfAborted();
      const task = work(versions)
        .catch((reason: unknown) => {
          failed ??= { reason };
        })
        .finally(() => running.delete(task));
      running.add(task);
      if (running.size >= PARALLEL) await Promise.race(running);
      if (failed) throw failed.reason;
    };
    try {
      // A file is complete when a page has come that is about others only. Until then its versions wait, because not
      // every store lists contents and deletions in the order in which they happened.
      const waiting = new Map<string, Version[]>();
      let from: { KeyMarker?: string; VersionIdMarker?: string } | null = {};
      while (from) {
        signal?.throwIfAborted();
        const page: ListObjectVersionsCommandOutput = await this.client.send(
          new ListObjectVersionsCommand({ Bucket: this.bucket, ...from }),
        );
        const here = new Set<string>();
        for (const version of versionsIn(page)) {
          const file = waiting.get(version.key);
          if (file) file.push(version);
          else waiting.set(version.key, [version]);
          here.add(version.key);
        }
        for (const [key, file] of here.size > 0 ? waiting : []) {
          if (here.has(key)) continue;
          waiting.delete(key);
          await start(file.sort(newestFirst));
        }
        from = page.IsTruncated
          ? { KeyMarker: page.NextKeyMarker, VersionIdMarker: page.NextVersionIdMarker }
          : null;
      }
      for (const file of waiting.values()) await start(file.sort(newestFirst));
    } finally {
      await Promise.all(running);
    }
    if (failed) throw failed.reason;
  }
}

const status = (err: S3ServiceException) => err.$metadata.httpStatusCode ?? 0;

/** Contents and deletions come as two lists */
const versionsIn = (page: ListObjectVersionsCommandOutput): Version[] =>
  [
    ...(page.Versions ?? []).map((v) => ({ ...v, deletion: false })),
    ...(page.DeleteMarkers ?? []).map((v) => ({ ...v, deletion: true })),
  ].map((v) => ({
    key: v.Key!,
    id: v.VersionId!,
    at: v.LastModified!,
    latest: !!v.IsLatest,
    deletion: v.deletion,
  }));

const newestFirst = (a: Version, b: Version) =>
  Number(b.latest) - Number(a.latest) ||
  b.at.getTime() - a.at.getTime() ||
  // Within one moment a file is written before it is deleted
  Number(b.deletion) - Number(a.deletion);
