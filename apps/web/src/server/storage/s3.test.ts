import { createServer, type AddressInfo, type Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeS3 } from '../../../test/fake-s3';
import { S3Storage } from './s3';

const KEYS = {
  bucket: 'files',
  region: 'auto',
  accessKeyId: 'id',
  secretAccessKey: 'secret',
  forcePathStyle: true,
};

describe('S3Storage', () => {
  let s3: FakeS3;
  let storage: S3Storage;
  beforeEach(async () => {
    s3 = new FakeS3('files');
    storage = new S3Storage({ ...KEYS, endpoint: await s3.start() });
  });
  afterEach(() => s3.stop());

  it('writes, reads, describes and deletes a file', async () => {
    const key = 'org/a/assets/logo.svg';
    await storage.put(key, Buffer.from('<svg/>'), 'image/svg+xml');
    expect(await storage.get(key)).toEqual({
      body: Buffer.from('<svg/>'),
      contentType: 'image/svg+xml',
      size: 6,
    });
    expect(await storage.head(key)).toEqual({ contentType: 'image/svg+xml', size: 6 });
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
    expect(await storage.head(key)).toBeNull();
    await storage.check();
    expect(s3.files).toEqual([]);
  });

  it('refuses keys that point elsewhere', async () => {
    for (const key of ['../escape', 'a/../../b', '/abs', 'a//b', ''])
      await expect(storage.put(key, Buffer.from('x'), 'text/plain')).rejects.toThrow();
  });

  it('lists the files of a folder, however many answers that takes', async () => {
    s3.pageSize = 2;
    const mine = ['org/1/a', 'org/1/b/c', 'org/1/d', 'org/1/e', 'org/1/f'];
    for (const key of [...mine, 'org/12/a', 'public/1/a'])
      await storage.put(key, Buffer.from('x'), 'text/plain');
    const listed = await storage.list('org/1/');
    expect(listed.map((f) => f.key)).toEqual(mine);
    expect(Date.now() - listed[0]!.at.getTime()).toBeLessThan(10_000);
    expect(await storage.list('org/2/')).toEqual([]);
    // Would take in the files of others
    await expect(storage.list('org/1')).rejects.toThrow();
  });

  it('does not take a missing bucket or a refused key for a missing file', async () => {
    const elsewhere = new S3Storage({ ...KEYS, bucket: 'other', endpoint: s3.url });
    await expect(elsewhere.get('a')).rejects.toMatchObject({ name: 'NoSuchBucket' });
    s3.refuse = { status: 403, code: 'AccessDenied' };
    await expect(storage.get('a')).rejects.toMatchObject({ name: 'AccessDenied' });
    await expect(storage.head('a')).rejects.toThrow();
  });

  it('gives up on a store that takes the connection and says nothing', async () => {
    const sockets = new Set<Socket>();
    const silent = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => {});
    });
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    try {
      const waiting = new S3Storage({
        ...KEYS,
        endpoint: `http://127.0.0.1:${(silent.address() as AddressInfo).port}`,
        timeLimits: { socketTimeout: 100 },
      });
      await expect(waiting.get('a')).rejects.toMatchObject({ name: 'TimeoutError' });
      expect(sockets.size).toBe(3);
    } finally {
      for (const socket of sockets) socket.destroy();
      silent.close();
    }
  });
});
