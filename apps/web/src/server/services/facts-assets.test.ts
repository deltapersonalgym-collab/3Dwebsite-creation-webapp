import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner, minimalGlb, PNG_1x1 } from '../../../test/factories';
import { testDb } from '../../../test/db';
import {
  deleteAsset,
  getAsset,
  listAssets,
  readAssetFile,
  readAssetThumbnail,
  replaceAsset,
  updateAssetMeta,
  uploadAsset,
} from './assets';
import { thumbnailKey } from '../publish/images';
import { getStorage } from '../storage';
import type { OrgContext } from './context';
import { createFact, factUsage, listFacts, reviewFact, updateFact } from './facts';
import { detectMedia } from '@/lib/files/media';
import { applyEdit, createSite, getDraft } from './sites';

const { db, close } = testDb();
afterAll(close);

let ctx: OrgContext;
let siteId: string;

beforeAll(async () => {
  ({ ctx } = await createOwner(db));
  siteId = (await createSite(ctx, { name: '素材テスト' })).site.id;
});

describe('事業情報', () => {
  it('出典・確認状態を持ち、値の変更で未確認に戻る', async () => {
    const fact = await createFact(ctx, siteId, {
      key: 'product.r1.power',
      category: 'offering',
      label: 'R1 消費電力',
      value: '24W',
      source: 'document',
      sourceDetail: 'R1 仕様書 2026年版 p.3',
    });
    expect(fact.status).toBe('unverified');
    const verified = await reviewFact(ctx, siteId, fact.id, { status: 'verified' });
    expect(verified.status).toBe('verified');
    expect(verified.verifiedBy).toBe(ctx.userId);
    const same = await updateFact(ctx, siteId, fact.id, { label: 'R1の消費電力' });
    expect(same.status).toBe('verified');
    const changed = await updateFact(ctx, siteId, fact.id, { value: '22W' });
    expect(changed).toMatchObject({ status: 'unverified', version: 2, verifiedBy: null });
    await expect(
      createFact(ctx, siteId, {
        key: 'product.r1.power',
        category: 'offering',
        label: 'x',
        value: 'y',
      }),
    ).rejects.toMatchObject({ status: 409 });
    const unverified = (await listFacts(ctx, siteId)).filter((f) => f.status === 'unverified');
    expect(unverified.map((f) => f.key)).toContain('product.r1.power');
  });

  it('設計データ内の参照箇所（参照ページ）を求める', async () => {
    const draft = await getDraft(ctx, siteId);
    const home = draft.document.pages[0]!;
    const r = await applyEdit(ctx, siteId, {
      baseRevisionId: draft.revision.id,
      ops: [
        {
          op: 'add_section',
          pageId: home.id,
          section: {
            id: 'sec_spec000009',
            type: 'specs',
            props: {
              heading: '仕様',
              rows: [
                {
                  id: 'itm_spec000009',
                  label: '消費電力',
                  value: '22W',
                  factKey: 'product.r1.power',
                },
              ],
            },
          },
        },
      ],
    });
    const usage = factUsage(r.document).get('product.r1.power');
    expect(usage).toEqual([{ pageId: home.id, pageTitle: 'トップ', sectionId: 'sec_spec000009' }]);
  });
});

describe('素材', () => {
  it('内容から種類を判定し、偽装・危険なファイルを拒否する', async () => {
    expect(detectMedia(PNG_1x1)).toMatchObject({
      kind: 'image',
      contentType: 'image/png',
      width: 1,
      height: 1,
    });
    expect(detectMedia(minimalGlb())).toMatchObject({
      kind: 'model',
      contentType: 'model/gltf-binary',
    });
    expect(
      detectMedia(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>')),
    ).toMatchObject({ contentType: 'image/svg+xml' });
    expect(detectMedia(Buffer.from('<svg><script>alert(1)</script></svg>'))).toBeNull();
    expect(detectMedia(Buffer.from('<svg onload="alert(1)"></svg>'))).toBeNull();
    expect(detectMedia(Buffer.from('#!/bin/sh\nrm -rf /'))).toBeNull();
    await expect(
      uploadAsset(ctx, { bytes: Buffer.from('MZ\x90\x00'), filename: 'evil.png' }, {}),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      uploadAsset(ctx, { bytes: Buffer.alloc(0), filename: 'empty.png' }, {}),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('権利・出典・利用条件と版を持ち、差し替えの影響（版固定の有無）を示す', async () => {
    const up = await uploadAsset(
      ctx,
      { bytes: PNG_1x1, filename: '製品写真.png' },
      { siteId, rights: 'owned', source: '自社撮影', credit: '撮影: 広報部' },
    );
    expect(up.version).toMatchObject({
      version: 1,
      contentType: 'image/png',
      width: 1,
      height: 1,
      originalFilename: '製品写真.png',
    });
    expect(up.version.storageKey).toMatch(
      new RegExp(`^org/${ctx.orgId}/assets/${up.asset.id}/v1/`),
    );

    const draft = await getDraft(ctx, siteId);
    const home = draft.document.pages[0]!;
    await applyEdit(ctx, siteId, {
      baseRevisionId: draft.revision.id,
      ops: [
        {
          op: 'update_section',
          pageId: home.id,
          sectionId: home.sections[0]!.id,
          changes: { props: { media: { assetId: up.asset.id } } },
        },
        { op: 'update_theme', changes: { logo: { assetId: up.asset.id, version: 1 } } },
      ],
    });
    const info = await getAsset(ctx, up.asset.id);
    expect(info.usage.map((u) => [u.location, u.followsLatest])).toEqual([
      ['ロゴ', false],
      ['メインビジュアル', true],
    ]);

    await expect(
      replaceAsset(ctx, up.asset.id, { bytes: minimalGlb(), filename: 'x.glb' }),
    ).rejects.toMatchObject({ status: 400 });
    const replaced = await replaceAsset(ctx, up.asset.id, {
      bytes: PNG_1x1,
      filename: '製品写真v2.png',
    });
    expect(replaced.asset.currentVersion).toBe(2);
    expect((await readAssetFile(ctx, up.asset.id)).version.version).toBe(2);
    expect((await readAssetFile(ctx, up.asset.id, 1)).body.equals(PNG_1x1)).toBe(true);

    await updateAssetMeta(ctx, up.asset.id, { rights: 'licensed', usageTerms: 'Web掲載のみ' });
    expect(
      (await listAssets(ctx, { siteId })).find((r) => r.asset.id === up.asset.id)?.asset,
    ).toMatchObject({ rights: 'licensed', usageTerms: 'Web掲載のみ' });

    await expect(deleteAsset(ctx, up.asset.id)).rejects.toMatchObject({ code: 'asset_in_use' });
    const unused = await uploadAsset(ctx, { bytes: PNG_1x1, filename: 'unused.png' }, {});
    await deleteAsset(ctx, unused.asset.id);
    await expect(getAsset(ctx, unused.asset.id)).rejects.toMatchObject({ status: 404 });
  });

  it('makes a small picture once and serves the kept one afterwards', async () => {
    const bytes = await sharp({
      create: { width: 1600, height: 800, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();
    const { asset, version } = await uploadAsset(ctx, { bytes, filename: 'wide.png' }, {});
    const key = thumbnailKey(version.storageKey);
    expect(await getStorage().head(key)).toBeNull();
    const first = (await readAssetThumbnail(ctx, asset.id))!;
    expect(first.contentType).toBe('image/webp');
    expect(await sharp(first.body).metadata()).toMatchObject({ width: 480, height: 240 });
    expect(await getStorage().head(key)).not.toBeNull();

    // What is kept is what is sent, so nothing is made a second time
    await getStorage().put(key, Buffer.from('kept'), 'image/webp');
    expect((await readAssetThumbnail(ctx, asset.id, 1))!.body.toString()).toBe('kept');

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>');
    const drawing = await uploadAsset(ctx, { bytes: svg, filename: 'mark.svg' }, {});
    expect(await readAssetThumbnail(ctx, drawing.asset.id)).toBeNull();

    // Another organization cannot see it either way
    const { ctx: other } = await createOwner(db);
    await expect(readAssetThumbnail(other, asset.id)).rejects.toMatchObject({ status: 404 });
  });
});
