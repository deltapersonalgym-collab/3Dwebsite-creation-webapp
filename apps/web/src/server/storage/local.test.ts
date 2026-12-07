import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalStorage } from './local';

describe('LocalStorage', () => {
  let dir: string;
  let storage: LocalStorage;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'mirai-storage-'));
    storage = new LocalStorage(dir);
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('保存・取得・メタ情報・削除ができる', async () => {
    await storage.put('org/a/assets/logo.svg', Buffer.from('<svg/>'), 'image/svg+xml');
    const got = await storage.get('org/a/assets/logo.svg');
    expect(got?.body.toString()).toBe('<svg/>');
    expect(got?.contentType).toBe('image/svg+xml');
    expect(await storage.head('org/a/assets/logo.svg')).toEqual({
      contentType: 'image/svg+xml',
      size: 6,
    });
    await storage.delete('org/a/assets/logo.svg');
    expect(await storage.get('org/a/assets/logo.svg')).toBeNull();
    expect(await storage.head('org/a/assets/logo.svg')).toBeNull();
  });

  it('保存先の外を指すキーを拒否する', async () => {
    for (const key of ['../escape', 'a/../../b', '/abs', 'a//b', '']) {
      await expect(storage.put(key, Buffer.from('x'), 'text/plain')).rejects.toThrow();
    }
  });

  it('稼働確認が通る', async () => {
    await expect(storage.check()).resolves.toBeUndefined();
  });
});
