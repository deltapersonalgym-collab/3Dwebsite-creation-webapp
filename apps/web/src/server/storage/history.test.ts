import { desc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testDb } from '../../../test/db';
import { FakeS3 } from '../../../test/fake-s3';
import { runAdminCommand } from '../admin';
import { auditEvents } from '../db/schema';
import { withSystem } from '../db/tenant';
import { forgetFiles } from '../services/maintenance';
import * as storages from '.';
import { DELETED_FILES_DAYS } from './history';
import { S3Storage } from './s3';

const day = (n: number) => new Date(Date.UTC(2026, 11, n));

describe('BucketHistory', () => {
  let s3: FakeS3;
  let storage: S3Storage;
  beforeEach(async () => {
    s3 = new FakeS3('files');
    s3.keepsVersions = true;
    storage = new S3Storage({
      bucket: 'files',
      region: 'auto',
      accessKeyId: 'id',
      secretAccessKey: 'secret',
      forcePathStyle: true,
      endpoint: await s3.start(),
    });
  });
  afterEach(() => s3.stop());

  const at = async (n: number, work: () => Promise<unknown>) => {
    s3.now = () => day(n);
    await work();
  };
  const put = (key: string, text: string) => storage.put(key, Buffer.from(text), 'text/plain');
  const read = async (key: string) => (await storage.get(key))?.body.toString() ?? null;
  /** Everything that lies in the bucket, also what cannot be read any more */
  const kept = () =>
    Object.fromEntries(
      [...s3.versions].map(([key, versions]) => [
        key,
        versions.map((v) => v.content?.body.toString() ?? null),
      ]),
    );

  /** Pages of three: the versions of a file go on in the next one */
  const story = async () => {
    s3.pageSize = 3;
    await at(1, () => put('org/a/logo', 'one'));
    await at(1, () => put('org/a/photo', 'photo'));
    await at(1, () => put('org/b/film', 'film'));
    await at(1, () => put('org/b/kept', 'kept'));
    await at(3, () => put('org/a/logo', 'two'));
    await at(5, () => storage.delete('org/b/film'));
    await at(8, () => put('org/a/logo', 'three'));
    await at(9, () => storage.delete('org/a/photo'));
    await at(10, () => storage.delete('org/a/photo'));
    await at(10, () => storage.delete('org/b/never-there'));
  };

  it('knows whether the bucket keeps anything', async () => {
    expect(await storage.history.isKept()).toBe(true);
    s3.keepsVersions = false;
    expect(await storage.history.isKept()).toBe(false);
    s3.keepsVersions = null; // Cloudflare R2, for one, answers that it has no such thing
    expect(await storage.history.isKept()).toBe(false);
    s3.refuse = { status: 403, code: 'AccessDenied' };
    await expect(storage.history.isKept()).rejects.toMatchObject({ name: 'AccessDenied' });
  });

  it('forgets what was replaced or deleted before a day, and never what is there now', async () => {
    await story();
    // The first logo (until the 3rd), the film and its deletion (5th)
    expect(await storage.history.forget(day(6))).toBe(3);
    expect(kept()).toEqual({
      'org/a/logo': ['three', 'two'],
      'org/a/photo': [null, null, 'photo'],
      'org/b/kept': ['kept'],
      'org/b/never-there': [null],
    });
    expect(await storage.history.forget(day(6))).toBe(0);
    await storage.history.forget(day(20));
    expect(kept()).toEqual({ 'org/a/logo': ['three'], 'org/b/kept': ['kept'] });
  });

  it('brings back the files that were deleted since a moment', async () => {
    await story();
    expect(await storage.history.deletedSince(day(6))).toEqual(['org/a/photo']);
    expect(await read('org/a/photo')).toBeNull();
    expect(await storage.history.deletedSince(day(6), { apply: true })).toEqual(['org/a/photo']);
    expect(await read('org/a/photo')).toBe('photo');
    expect(await read('org/b/film')).toBeNull();
    // Deleted twice: it was gone on the 9th already
    await at(9, () => storage.delete('org/a/photo'));
    await at(10, () => storage.delete('org/a/photo'));
    expect(await storage.history.deletedSince(day(10))).toEqual([]);
  });

  it('knows what was last, in whatever order and on however many pages the bucket says it', async () => {
    s3.deletionsLast = true;
    for (const pageSize of [1, 2, 3, 4, 5, 1000]) {
      s3.versions.clear();
      await story();
      s3.pageSize = pageSize;
      const once = `${pageSize} in one page`;
      expect(await storage.history.deletedSince(day(6)), once).toEqual(['org/a/photo']);
      expect(await storage.history.forget(day(6)), once).toBe(3);
      // What was deleted stays deleted, and is gone in the end
      expect(await read('org/a/photo'), once).toBeNull();
      await storage.history.forget(day(20));
      expect(kept(), once).toEqual({ 'org/a/logo': ['three'], 'org/b/kept': ['kept'] });
    }
  });

  it('leaves nothing of a health check in the bucket', async () => {
    await storage.check();
    expect(s3.versions.size).toBe(0);
  });

  it('stops when it is told to, and reports a refusal', async () => {
    await story();
    await expect(storage.history.forget(day(20), AbortSignal.abort())).rejects.toThrow();
    expect(Object.keys(kept())).toHaveLength(5);
    s3.refuse = { status: 403, code: 'AccessDenied' };
    await expect(storage.history.forget(day(20))).rejects.toMatchObject({ name: 'AccessDenied' });
  });

  it('is cleared every night of what nobody may restore any more', async () => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
    s3.now = () => ago(DELETED_FILES_DAYS + 2);
    await put('old', 'old');
    await put('recent', 'recent');
    s3.now = () => ago(DELETED_FILES_DAYS + 1);
    await storage.delete('old');
    s3.now = () => ago(DELETED_FILES_DAYS - 1);
    await storage.delete('recent');
    expect(await forgetFiles(storage)).toBe(2);
    expect(kept()).toEqual({ recent: [null, 'recent'] });
    s3.keepsVersions = false;
    expect(await forgetFiles(storage)).toBeNull();
  });

  it('is within reach of the command line', async () => {
    const { db, close } = testDb();
    const used = vi.spyOn(storages, 'getStorage').mockReturnValue(storage);
    const run = async (...args: string[]) => {
      const { code, message } = await runAdminCommand(db, ['files', ...args]);
      return `${code} ${message}`;
    };
    try {
      await story();
      const listed = await run('restore', '2026-12-06T09:00+09:00');
      expect(listed).toMatch(
        /^0 2026-12-06T00:00:00\.000Z から後に消したファイル：1 件\n {2}org\/a\/photo\n/,
      );
      expect(listed).toContain('--apply');
      expect(await read('org/a/photo')).toBeNull();
      expect(await run('restore', '2026-12-06T09:00+09:00', '--apply')).toContain(
        'すべて戻しました',
      );
      expect(await read('org/a/photo')).toBe('photo');
      const [audit] = await withSystem(db, (tx) =>
        tx
          .select()
          .from(auditEvents)
          .where(eq(auditEvents.action, 'platform.files_restore'))
          .orderBy(desc(auditEvents.createdAt)),
      );
      expect(audit?.data).toMatchObject({ files: 1, since: '2026-12-06T00:00:00.000Z' });
      // 9 o'clock where?
      expect(await run('restore', '2026-12-06T09:00')).toMatch(/^2 使い方/);
      expect(await run('restore', 'yesterday')).toMatch(/^2 使い方/);
      s3.keepsVersions = false;
      expect(await run('restore', '2026-12-06T09:00Z')).toMatch(/^1 この保存先は/);
    } finally {
      used.mockRestore();
      await close();
    }
  });
});
