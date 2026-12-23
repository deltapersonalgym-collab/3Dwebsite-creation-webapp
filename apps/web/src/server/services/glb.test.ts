import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { buildTestGlb } from '../../../test/glb';
import { inspectGlb } from '@/lib/files/glb';
import { getConfig } from '../config';
import type { AppError } from '../errors';
import { localizeError } from '../i18n-errors';
import { getAsset, replaceAsset, uploadAsset } from './assets';
import type { OrgContext } from './context';

describe('inspectGlb', () => {
  it('メッシュ・三角形数・アニメーション名を読み取る', () => {
    expect(inspectGlb(buildTestGlb({ animation: true }))).toEqual({
      meshes: 1,
      triangles: 12,
      animations: ['spin'],
      extensionsUsed: [],
    });
    expect(inspectGlb(buildTestGlb({ shape: 'pyramid' })).triangles).toBe(6);
  });

  it('外部ファイル参照・未対応の必須拡張・壊れたファイルを拒否する', () => {
    expect(() => inspectGlb(buildTestGlb({ externalImage: true }))).toThrow('file_glb_image');
    expect(() => inspectGlb(buildTestGlb({ requiredExtension: 'EXT_unknown_magic' }))).toThrow(
      'file_glb_extension',
    );
    const glb = buildTestGlb();
    expect(() => inspectGlb(glb.subarray(0, glb.length - 10))).toThrow('file_glb_cut');
    expect(() => inspectGlb(Buffer.from('not a glb at all, really'))).toThrow('file_glb_format');
  });

  it('Draco・Meshopt（中身のない予備のバッファーつき）・KTX2 で圧縮したモデルを受け付ける', () => {
    const file = path.join(import.meta.dirname, '../../../e2e/fixtures/models/compressed.glb');
    expect(inspectGlb(readFileSync(file))).toEqual({
      meshes: 2,
      triangles: 652,
      animations: [],
      extensionsUsed: [
        'KHR_draco_mesh_compression',
        'EXT_meshopt_compression',
        'KHR_texture_basisu',
      ],
    });
  });
});

describe('3Dモデル素材', () => {
  const { db, close } = testDb();
  afterAll(close);
  let ctx: OrgContext;
  beforeAll(async () => {
    ctx = (await createOwner(db)).ctx;
  });

  it('GLB を登録すると詳細を保存し、同じ種類で差し替えられる', async () => {
    const up = await uploadAsset(
      ctx,
      { bytes: buildTestGlb({ animation: true }), filename: '製品.glb' },
      { rights: 'owned', source: '自社の設計データ' },
    );
    expect(up.asset.kind).toBe('model');
    const v2 = await replaceAsset(ctx, up.asset.id, {
      bytes: buildTestGlb({ shape: 'pyramid' }),
      filename: '製品v2.glb',
    });
    expect(v2.asset.currentVersion).toBe(2);
    const info = await getAsset(ctx, up.asset.id);
    const byVersion = Object.fromEntries(info.versions.map((v) => [v.version, v.details]));
    expect(byVersion[1]).toEqual({
      model: { meshes: 1, triangles: 12, animations: ['spin'], extensionsUsed: [] },
    });
    expect(byVersion[2]?.model?.triangles).toBe(6);
    await expect(
      uploadAsset(ctx, { bytes: buildTestGlb({ externalImage: true }), filename: 'x.glb' }, {}),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('says in every language what is wrong with a file', async () => {
    const failure = (bytes: Buffer): Promise<AppError> =>
      uploadAsset(ctx, { bytes, filename: 'x' }, {}).then(
        () => expect.unreachable('accepted'),
        (e) => e,
      );
    const magic = await failure(buildTestGlb({ requiredExtension: 'EXT_unknown_magic' }));
    expect(magic).toMatchObject({
      status: 400,
      message: 'GLBファイルを読み込めません：対応していない拡張機能です（EXT_unknown_magic）',
    });
    for (const [bytes, status] of [
      [Buffer.alloc(0), 400],
      [Buffer.from('#!/bin/sh'), 400],
      [Buffer.alloc(getConfig().UPLOAD_MAX_BYTES + 1), 413],
    ] as const) {
      const e = await failure(bytes);
      expect(e).toMatchObject({ status, message: expect.stringMatching(/ファイル/) });
      for (const locale of ['en', 'ko'] as const) {
        const text = localizeError(locale, e.code, e.message, e.details);
        expect(text).toMatch(/file|파일/);
        expect(text).not.toMatch(/[ぁ-ん]|[{}]/);
      }
    }
    expect(localizeError('en', magic.code, magic.message, magic.details)).toContain(
      'EXT_unknown_magic',
    );
  });
});
