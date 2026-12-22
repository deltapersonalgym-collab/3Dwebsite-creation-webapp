import { afterEach, describe, expect, it, vi } from 'vitest';
import { PNG_1x1 } from '../../../../../../../../test/factories';
import { buildTestGlb } from '../../../../../../../../test/glb';
import { LocalFiles, type LocalFile } from './local-files';

const MAX = 1024 * 1024;
const fileOf = (bytes: Uint8Array | string, name: string, type = '') =>
  new File([bytes as BlobPart], name, { type });
const library = (o: { keep?: (f: LocalFile) => Promise<void>; max?: number } = {}) =>
  new LocalFiles([], { max: MAX, problem: (e) => `${e.code} ${e.params.max ?? ''}`.trim(), ...o });

afterEach(() => vi.restoreAllMocks());

describe('files that stay in the browser', () => {
  it('lists what was added, newest first, with what its content says', async () => {
    const files = library();
    const seen: number[] = [];
    files.subscribe(() => seen.push(files.get().uploading));
    const photo = await files.upload(fileOf(PNG_1x1, 'photo.jpg', 'image/jpeg'));
    expect(photo.asset).toMatchObject({ kind: 'image', name: 'photo.jpg', currentVersion: 1 });
    expect(photo.asset.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/);
    expect(photo.version).toMatchObject({ contentType: 'image/png', width: 1, height: 1 });
    const model = await files.upload(fileOf(buildTestGlb({ animation: true }), 'chair.glb'));
    expect(model.version.details?.model).toMatchObject({ triangles: 12, animations: ['spin'] });
    expect(files.get().assets.map((a) => a.asset.name)).toEqual(['chair.glb', 'photo.jpg']);
    expect(files.get().uploading).toBe(0);
    expect(Math.max(...seen)).toBe(1);
  });

  it('refuses the same files as an upload, with the reason', async () => {
    const files = library();
    await expect(files.upload(fileOf('', 'empty.png'))).rejects.toMatchObject({
      status: 400,
      message: 'file_empty',
    });
    await expect(files.upload(fileOf('#!/bin/sh', 'script.png'))).rejects.toMatchObject({
      code: 'file_type',
    });
    await expect(
      files.upload(fileOf('<svg onload="alert(1)"></svg>', 'a.svg')),
    ).rejects.toMatchObject({ code: 'file_type' });
    const large = fileOf('x', 'large.png');
    Object.defineProperty(large, 'size', { value: MAX + 1 });
    const read = vi.spyOn(large, 'arrayBuffer');
    await expect(files.upload(large)).rejects.toMatchObject({
      status: 413,
      message: 'file_too_large 1',
    });
    expect(read).not.toHaveBeenCalled();
    expect(files.get()).toMatchObject({ assets: [], uploading: 0 });
  });

  it('gives every file one address, and none to files it does not have', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const files = library();
    const { asset } = await files.upload(fileOf(PNG_1x1, 'a.png'));
    const url = files.url({ assetId: asset.id });
    expect(url).toMatch(/^blob:/);
    expect(files.url({ assetId: asset.id, version: 1 }, true)).toBe(url);
    expect(files.url({ assetId: '5b1f6a7e-0000-4000-8000-000000000000' })).toBeNull();
    files.close();
    expect(revoke).toHaveBeenCalledWith(url);
    // React mounts a component twice in development
    expect(files.url({ assetId: asset.id })).toMatch(/^blob:/);
    files.close();
  });

  it('hands each file on to be kept', async () => {
    const keep = vi.fn(async (_: LocalFile) => {});
    await library({ keep }).upload(fileOf(PNG_1x1, 'a.png'));
    expect(keep).toHaveBeenCalledTimes(1);
    expect(keep.mock.calls[0]![0].blob.type).toBe('image/png');
  });
});
