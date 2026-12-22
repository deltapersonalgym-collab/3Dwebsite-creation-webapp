import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { buildTestGlb } from '../../../test/glb';
import { getAsset, replaceAsset, uploadAsset } from './assets';
import type { OrgContext } from './context';
import { inspectGlb } from './glb';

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
    expect(() => inspectGlb(buildTestGlb({ externalImage: true }))).toThrow(/外部の画像/);
    expect(() => inspectGlb(buildTestGlb({ requiredExtension: 'EXT_unknown_magic' }))).toThrow(
      /対応していない拡張機能/,
    );
    const glb = buildTestGlb();
    expect(() => inspectGlb(glb.subarray(0, glb.length - 10))).toThrow(/途中で切れて/);
    expect(() => inspectGlb(Buffer.from('not a glb at all, really'))).toThrow(/GLB形式/);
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
});
