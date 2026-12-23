import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { newId, sourceHash, translatableFields } from '@mirai/site-schema';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOwner, PNG_1x1 } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc } from '../ai/fixtures';
import { assets, siteDomains, sitePublications, siteRevisions, sites } from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { claimNextJob, getJob } from '../jobs/queue';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite, type ServeDeps } from '../publish/serve';
import { getStorage, type ObjectStorage } from '../storage';
import { deleteAsset, uploadAsset } from './assets';
import type { OrgContext } from './context';
import {
  cancelPublication,
  checkDraftForPublish,
  listPublications,
  requestPublish,
  restorePublication,
} from './publications';
import { createPublishHandler, type PublishHandlerOptions } from './publish-build';
import { createFact, reviewFact } from './facts';
import { applyEdit, createSite, getDraft } from './sites';

const { db, close } = testDb();

const BASE = 'sites.localhost';
/**
 * 試験のリース。ハートビート（リースの1/3ごと）で中止を伝えるため短めにするが、
 * 並行実行の負荷で処理が止まってもリースを失わない長さにする
 */
const LEASE_MS = 2000;
/** この試験の組織のジョブだけを処理する（並行して動く他の試験のジョブを取らない） */
const orgIds: string[] = [];
const worker = (opts: PublishHandlerOptions = {}) =>
  new JobWorker({ db, handlers: [createPublishHandler(opts)], leaseMs: LEASE_MS, orgIds });

/** 待機中の公開ジョブを（再試行の待ち時間を飛ばして）1件実行する */
async function runJob(opts: PublishHandlerOptions = {}) {
  await db.execute(
    // この試験の組織の行だけを更新する（他の試験の行をロックして取りこぼさせない）
    sql`update jobs set run_at = now() where type = 'site.publish' and status = 'queued' and org_id = ${owner.ctx.orgId}::uuid`,
  );
  return worker(opts).runOnce();
}

const deps = (over: Partial<ServeDeps> = {}): ServeDeps => ({
  db,
  storage: getStorage(),
  cacheMs: 0,
  sitesBaseDomain: BASE,
  httpsOnly: false,
  now: Date.now,
  ...over,
});

async function get(host: string, path = '/', init: RequestInit = {}, d = deps()) {
  const res = await serveSite(
    new Request(`http://${host}${path}`, init),
    host,
    path.split('?')[0]!,
    d,
  );
  return { res, text: init.method === 'HEAD' ? '' : await res.text() };
}

const rid = () => `req_${randomUUID()}`;

async function publish(ctx: OrgContext, siteId: string) {
  const draft = await getDraft(ctx, siteId);
  return requestPublish(ctx, siteId, { requestId: rid(), revisionId: draft.revision.id });
}

async function rename(ctx: OrgContext, siteId: string, name: string) {
  const draft = await getDraft(ctx, siteId);
  await applyEdit(ctx, siteId, {
    baseRevisionId: draft.revision.id,
    ops: [{ op: 'update_meta', changes: { name } }],
  });
}

async function seedDoc(ctx: OrgContext, siteId: string) {
  const doc = editFixtureDoc();
  await withOrg(db, ctx.orgId, async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
    const number = site!.draftRevisionNumber + 1;
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId,
        orgId: ctx.orgId,
        number,
        parentRevisionId: site!.draftRevisionId,
        schemaVersion: doc.schemaVersion,
        document: doc,
        source: 'import',
        summary: '試験用のサイト',
      })
      .returning();
    await tx
      .update(sites)
      .set({ draftRevisionId: rev!.id, draftRevisionNumber: number })
      .where(eq(sites.id, siteId));
  });
  return doc;
}

async function siteRow(siteId: string) {
  const [s] = await withSystem(db, (tx) => tx.select().from(sites).where(eq(sites.id, siteId)));
  return s!;
}

/** 書き込みを n 回目以降で失敗させる保存先（公開ビルドの途中停止の再現） */
function failingStorage(failFrom: number): ObjectStorage {
  const real = getStorage();
  let puts = 0;
  return {
    driver: real.driver,
    get: (k) => real.get(k),
    head: (k) => real.head(k),
    delete: (k) => real.delete(k),
    list: (folder) => real.list(folder),
    check: () => real.check(),
    async put(k, body, type) {
      puts += 1;
      if (puts >= failFrom) throw new Error('storage unavailable (simulated)');
      return real.put(k, body, type);
    },
  };
}

let owner: Awaited<ReturnType<typeof createOwner>>;
let siteId: string;
let host: string;

beforeAll(async () => {
  owner = await createOwner(db, { orgName: '公開確認（試験）' });
  orgIds.push(owner.ctx.orgId);
});
afterAll(close);
beforeEach(async () => {
  await db.execute(
    // この試験の組織のジョブだけを止める（並行して動く他の試験のジョブに触れない）
    sql`update jobs set status = 'cancelled' where type = 'site.publish' and status in ('queued', 'running') and org_id = ${owner.ctx.orgId}::uuid`,
  );
  resetServeCacheForTests();
  const s = await createSite(owner.ctx, { name: '公開前のサイト' });
  siteId = s.site.id;
  host = `${s.site.subdomain}.${BASE}`;
});

describe('公開（ビルド完了後に参照を切り替える）', () => {
  it('公開前は未公開、公開すると静的HTMLが配信され、下書きの編集は次の公開まで出ない', async () => {
    expect(s(await get(host))).toEqual([404, true]);

    await rename(owner.ctx, siteId, '最初の公開');
    const { publication, created } = await publish(owner.ctx, siteId);
    expect(created).toBe(true);
    expect(publication).toMatchObject({ number: 1, status: 'queued', live: false });
    // ジョブ実行前は配信先が変わらない
    expect((await siteRow(siteId)).publishedPublicationId).toBeNull();

    expect(await runJob()).toBe(true);
    const live = await siteRow(siteId);
    expect(live.publishedPublicationId).toBe(publication.id);
    const page = await get(host);
    expect(page.res.status).toBe(200);
    expect(page.res.headers.get('x-voxigon-publication')).toBe('1');
    expect(page.text).toContain('最初の公開');
    expect(page.text).toContain(`<link rel="canonical" href="http://${host}/">`);
    // 3D演出のないページは JavaScript を読み込まない
    expect(page.text).not.toContain('<script type="module"');
    expect(page.res.headers.get('content-security-policy')).toContain("default-src 'self'");

    await rename(owner.ctx, siteId, '下書きの変更');
    expect((await get(host)).text).toContain('最初の公開');
    await publish(owner.ctx, siteId);
    await runJob();
    const second = await get(host);
    expect(second.text).toContain('下書きの変更');
    expect(second.res.headers.get('x-voxigon-publication')).toBe('2');
  });

  it('3D演出のあるページは枠の目印と実行ファイルを持ち、実行ファイル・404 も配信する', async () => {
    const doc = await seedDoc(owner.ctx, siteId);
    await publish(owner.ctx, siteId);
    await runJob();
    const product = doc.pages.find((p) => p.kind === 'product')!;
    const page = await get(host, `/${product.slug}`);
    expect(page.res.status).toBe(200);
    expect(page.text).toContain('data-voxigon-island="scene"');
    expect(page.text).toContain('data-voxigon-island-props');
    const script = /<script type="module" src="(\/_m\/r\/[^"]+)"/.exec(page.text)![1]!;
    const css = /<link rel="stylesheet" href="(\/_m\/r\/[^"]+)"/.exec(page.text)![1]!;
    const js = await get(host, script);
    expect(js.res.status).toBe(200);
    expect(js.res.headers.get('content-type')).toContain('javascript');
    expect(js.res.headers.get('cache-control')).toContain('immutable');
    expect((await get(host, css)).res.headers.get('content-type')).toContain('text/css');
    expect(page.text).toMatch(/data-voxigon-vendor="\/_m\/r\/vendor\/three-[^"]+\/"/);

    const missing = await get(host, '/no-such-page');
    expect(missing.res.status).toBe(404);
    expect(missing.text).toContain('ページが見つかりません');
    expect(missing.text).toContain('noindex');
    // 一覧にないファイルは返さない
    expect((await get(host, '/_m/r/../../etc/passwd')).res.status).toBe(404);
    expect((await get(host, '/_m/a/unknown.png')).res.status).toBe(404);
  });

  it('素材は公開版に固定して写し、権利未確認は警告、削除された素材は公開前検査で止める', async () => {
    const up = await uploadAsset(
      owner.ctx,
      { bytes: PNG_1x1, filename: 'hero.png' },
      { rights: 'unknown', siteId },
    );
    const draft = await getDraft(owner.ctx, siteId);
    const home = draft.document.pages[0]!;
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: draft.revision.id,
      ops: [
        {
          op: 'update_section',
          pageId: home.id,
          sectionId: home.sections[0]!.id,
          changes: { props: { media: { assetId: up.asset.id } } },
        },
      ],
    });
    const check = await checkDraftForPublish(owner.ctx, siteId);
    expect(check.canPublish).toBe(true);
    expect(check.checks.map((c) => c.code)).toContain('asset_rights_unknown');

    await publish(owner.ctx, siteId);
    await runJob();
    const page = await get(host);
    const img = /<img src="(\/_m\/a\/[0-9a-f]{64}\.png)"/.exec(page.text)![1]!;
    const asset = await get(host, img);
    expect(asset.res.status).toBe(200);
    expect(asset.res.headers.get('content-type')).toBe('image/png');
    expect(asset.res.headers.get('content-security-policy')).toContain('sandbox');
    const etag = asset.res.headers.get('etag')!;
    expect((await get(host, img, { headers: { 'if-none-match': etag } })).res.status).toBe(304);

    // 使用中の素材は管理画面からは消せない。別経路で消えた（データ不整合）場合も、
    // 公開済みのページと素材はそのまま配信され、次の公開は公開前検査で止まる
    expect(await deleteAsset(owner.ctx, up.asset.id).catch((e) => e.code)).toBe('asset_in_use');
    await withSystem(db, (tx) =>
      tx.update(assets).set({ deletedAt: new Date() }).where(eq(assets.id, up.asset.id)),
    );
    expect((await get(host, img)).res.status).toBe(200);
    const after = await checkDraftForPublish(owner.ctx, siteId);
    expect(after.canPublish).toBe(false);
    expect(after.checks.find((c) => c.level === 'error')?.code).toBe('asset_missing');
    const err = await publish(owner.ctx, siteId).catch((e) => e);
    expect(err).toMatchObject({ status: 422, code: 'publish_check_failed' });
  });
  it('写真は幅違いの版を作って srcset で選ばせ、最初の画面の写真は先に読む（M10）', async () => {
    const raw = Buffer.alloc(1300 * 975 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919 + (i >> 5) * 31) & 0xff;
    const jpeg = await sharp(raw, { raw: { width: 1300, height: 975, channels: 3 } })
      .jpeg()
      .toBuffer();
    const up = await uploadAsset(owner.ctx, { bytes: jpeg, filename: 'photo.jpg' }, { siteId });
    const draft = await getDraft(owner.ctx, siteId);
    const home = draft.document.pages[0]!;
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: draft.revision.id,
      ops: [
        {
          op: 'update_section',
          pageId: home.id,
          sectionId: home.sections[0]!.id,
          changes: { props: { media: { assetId: up.asset.id } } },
        },
        {
          op: 'add_section',
          pageId: home.id,
          section: {
            id: newId('section'),
            type: 'gallery',
            props: { images: [{ id: newId('item'), asset: { assetId: up.asset.id }, alt: '例' }] },
          },
        },
      ],
    });
    await publish(owner.ctx, siteId);
    await runJob();
    const page = await get(host);
    // 属性名の大文字・小文字は HTML では区別しない（React は srcSet・fetchPriority と書く）
    const imgs = [...page.text.matchAll(/<img [^>]*>/g)].map((m) => m[0].toLowerCase());
    const sha = /\/_m\/a\/([0-9a-f]{64})\.jpg/.exec(imgs[0]!)![1]!;
    const srcset = `/_m/a/${sha}-w480.jpg 480w, /_m/a/${sha}-w800.jpg 800w, /_m/a/${sha}-w1200.jpg 1200w, /_m/a/${sha}.jpg 1300w`;
    // 最初のセクションの写真：先に読む。下の写真集：遅延読み込み
    expect(imgs[0]).toContain(`srcset="${srcset}"`);
    expect(imgs[0]).toContain('sizes="(max-width: 640px) 100vw, 50vw"');
    expect(imgs[0]).toContain('fetchpriority="high"');
    expect(imgs[0]).not.toContain('loading="lazy"');
    expect(imgs[1]).toContain('loading="lazy"');
    expect(imgs[1]).toContain('sizes="(max-width: 640px) 100vw, 33vw"');
    const small = await get(host, `/_m/a/${sha}-w480.jpg`);
    expect(small.res.status).toBe(200);
    expect(small.res.headers.get('content-type')).toBe('image/jpeg');
    expect(small.res.headers.get('cache-control')).toContain('immutable');
    // 一覧にない幅は返さない
    expect((await get(host, `/_m/a/${sha}-w1600.jpg`)).res.status).toBe(404);
  });
});

describe('連打・競合・中断・復元', () => {
  it('同じ操作の再送は1件にまとめ、処理中の別の公開は 409、古い下書きの公開は拒否する', async () => {
    const draft = await getDraft(owner.ctx, siteId);
    const requestId = rid();
    const body = { requestId, revisionId: draft.revision.id };
    const results = await Promise.all([
      requestPublish(owner.ctx, siteId, body),
      requestPublish(owner.ctx, siteId, body),
      requestPublish(owner.ctx, siteId, body),
    ]);
    expect(new Set(results.map((r) => r.publication.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);

    const busy = await requestPublish(owner.ctx, siteId, {
      requestId: rid(),
      revisionId: draft.revision.id,
    }).catch((e) => e);
    expect(busy).toMatchObject({ status: 409, code: 'publish_busy' });

    await runJob();
    await rename(owner.ctx, siteId, '後から編集');
    const stale = await requestPublish(owner.ctx, siteId, {
      requestId: rid(),
      revisionId: draft.revision.id,
    }).catch((e) => e);
    expect(stale).toMatchObject({ status: 409, code: 'revision_conflict' });
    const rows = await withSystem(db, (tx) =>
      tx.select().from(sitePublications).where(eq(sitePublications.siteId, siteId)),
    );
    expect(rows).toHaveLength(1);
  });

  it('ビルドが途中で失敗しても従来の公開版を配信し、再試行後の公開版は1つ', async () => {
    await rename(owner.ctx, siteId, '従来の公開版');
    await publish(owner.ctx, siteId);
    await runJob();
    await rename(owner.ctx, siteId, '新しい公開版');
    const { publication } = await publish(owner.ctx, siteId);

    // 実行ファイルは写し済みのため、ページの書き込みで失敗させる
    await runJob({ storage: () => failingStorage(1) });
    const [failed] = await withSystem(db, (tx) =>
      tx.select().from(sitePublications).where(eq(sitePublications.id, publication.id)),
    );
    expect(failed).toMatchObject({ status: 'queued', error: { code: 'publish_build_failed' } });
    // 組織の利用者が読む記録に、サーバーの中の原因（保存先のアドレスやパス）を入れない
    expect(failed!.error).not.toHaveProperty('details');
    expect((await get(host)).text).toContain('従来の公開版');
    expect((await get(host)).res.headers.get('x-voxigon-publication')).toBe('1');

    await runJob();
    const page = await get(host);
    expect(page.text).toContain('新しい公開版');
    const { publications } = await listPublications(owner.ctx, siteId);
    expect(publications.filter((p) => p.live)).toHaveLength(1);
    expect(publications[0]).toMatchObject({ number: 2, status: 'succeeded', live: true });
    expect(publications[0]!.attempts).toBe(2);
  });

  it('ワーカーが停止（リース切れ）しても、再実行で1つの公開版になる。それまでは従来版', async () => {
    await rename(owner.ctx, siteId, '停止前');
    await publish(owner.ctx, siteId);
    await runJob();
    await rename(owner.ctx, siteId, '停止後');
    const { publication } = await publish(owner.ctx, siteId);
    // 別のワーカーが取得して途中で止まった状態（作成中・書きかけのページ）を作る
    const claimed = await claimNextJob(db, 'crashed-worker', ['site.publish'], 1, orgIds);
    const [row] = await withSystem(db, (tx) =>
      tx.select().from(sitePublications).where(eq(sitePublications.id, publication.id)),
    );
    expect(claimed?.id).toBe(row!.jobId);
    await withSystem(db, (tx) =>
      tx
        .update(sitePublications)
        .set({ status: 'building', attempts: 1 })
        .where(eq(sitePublications.id, publication.id)),
    );
    await getStorage().put(
      `published/${siteId}/${publication.id}/pages/index.html`,
      Buffer.from('<html>書きかけ'),
      'text/html',
    );
    expect((await get(host)).text).toContain('停止前');

    await new Promise((r) => setTimeout(r, 20));
    expect(await worker().runOnce()).toBe(true);
    const page = await get(host);
    expect(page.text).toContain('停止後');
    expect(page.text).not.toContain('書きかけ');
    expect((await getJob(db, claimed!.id))!.attempts).toBe(2);
    expect((await siteRow(siteId)).publishedPublicationId).toBe(publication.id);
  });

  it('ビルド中に中止すると、参照を切り替えずに従来版を配信する', async () => {
    await seedDoc(owner.ctx, siteId);
    await publish(owner.ctx, siteId);
    await runJob();
    await rename(owner.ctx, siteId, '中止される公開');
    const { publication } = await publish(owner.ctx, siteId);
    await runJob({
      afterPage: async (i) => {
        if (i !== 1) return;
        await cancelPublication(owner.ctx, siteId, publication.id);
        // ハートビート（リースの1/3ごと）で中止が伝わるまで待つ（2回分）
        await new Promise((r) => setTimeout(r, Math.ceil((LEASE_MS / 3) * 2) + 100));
      },
    });
    const { publications } = await listPublications(owner.ctx, siteId);
    expect(publications[0]).toMatchObject({ id: publication.id, status: 'cancelled', live: false });
    expect(publications[1]!.live).toBe(true);
    expect((await get(host)).text).not.toContain('中止される公開');
  });

  it('1つ前の公開版へ戻すとすぐに配信が切り替わり、再送は1件、配信中の版へは戻せない', async () => {
    await rename(owner.ctx, siteId, '第1版');
    await publish(owner.ctx, siteId);
    await runJob();
    await rename(owner.ctx, siteId, '第2版');
    await publish(owner.ctx, siteId);
    await runJob();
    expect((await get(host)).text).toContain('第2版');

    const { publications } = await listPublications(owner.ctx, siteId);
    const first = publications.find((p) => p.number === 1)!;
    const requestId = rid();
    const restored = await restorePublication(owner.ctx, siteId, {
      requestId,
      publicationId: first.id,
    });
    expect(restored.publication).toMatchObject({
      number: 3,
      kind: 'restore',
      status: 'succeeded',
      live: true,
      sourceNumber: 1,
    });
    const page = await get(host);
    expect(page.text).toContain('第1版');
    expect(page.res.headers.get('x-voxigon-publication')).toBe('3');

    const again = await restorePublication(owner.ctx, siteId, {
      requestId,
      publicationId: first.id,
    });
    expect(again).toMatchObject({ created: false, publication: { id: restored.publication.id } });
    const live = await restorePublication(owner.ctx, siteId, {
      requestId: rid(),
      publicationId: restored.publication.id,
    }).catch((e) => e);
    expect(live).toMatchObject({ status: 409, code: 'already_live' });
    // さらに #2 へ戻す（戻した版からも戻せる）
    const back = await restorePublication(owner.ctx, siteId, {
      requestId: rid(),
      publicationId: publications.find((p) => p.number === 2)!.id,
    });
    expect(back.publication).toMatchObject({ number: 4, sourceNumber: 2, live: true });
    expect((await get(host)).text).toContain('第2版');
    const audit = await withSystem(db, (tx) =>
      tx.execute(
        sql`select action from audit_events where target_id = ${siteId} and action like 'site.publish%' order by created_at`,
      ),
    );
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['site.publish.request', 'site.publish', 'site.publish.restore']),
    );
  });

  it('ジョブが終わったまま作成中の公開版は、次の操作で失敗として閉じる', async () => {
    const { publication } = await publish(owner.ctx, siteId);
    await withSystem(db, (tx) =>
      tx.execute(
        sql`update jobs set status = 'failed' where id = (select job_id from site_publications where id = ${publication.id})`,
      ),
    );
    const { publications } = await listPublications(owner.ctx, siteId);
    expect(publications[0]).toMatchObject({
      status: 'failed',
      error: { code: 'publish_job_lost' },
    });
    // 次の公開を受け付けられる
    expect((await publish(owner.ctx, siteId)).created).toBe(true);
  });
});

describe('検索向けの配信（M06）', () => {
  it('robots.txt・サイトマップ・構造化データは配信したホスト名の URL で、下書きのページは含めない', async () => {
    await seedDoc(owner.ctx, siteId);
    await publish(owner.ctx, siteId);
    await runJob();
    const robots = await get(host, '/robots.txt');
    expect(robots.res.status).toBe(200);
    expect(robots.res.headers.get('content-type')).toContain('text/plain');
    expect(robots.text).toContain(`Sitemap: http://${host}/sitemap.xml`);
    expect(robots.text).not.toContain('Disallow: /');

    const sitemap = await get(host, '/sitemap.xml');
    expect(sitemap.res.headers.get('content-type')).toContain('application/xml');
    const locs = [...sitemap.text.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([
      `http://${host}/`,
      `http://${host}/contact`,
      `http://${host}/ring-light`,
    ]);

    const product = await get(host, '/ring-light');
    expect(product.text).not.toContain('__VOXIGON_ORIGIN');
    const ld = JSON.parse(
      /<script type="application\/ld\+json">(.*?)<\/script>/.exec(product.text)![1]!,
    );
    expect(ld['@graph'].find((g: { '@type': string }) => g['@type'] === 'Product')).toMatchObject({
      url: `http://${host}/ring-light`,
      additionalProperty: [{ name: '消費電力', value: '24W' }],
    });
    expect(product.text).toContain('<meta name="description" content="');

    // 下書きに追加しただけのページはサイトマップに出ない
    const draft = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: draft.revision.id,
      ops: [
        {
          op: 'add_page',
          page: {
            id: 'pg_draft000001',
            slug: 'draft-only',
            title: '下書き',
            kind: 'custom',
            sections: [],
          },
        },
      ],
    });
    expect((await get(host, '/sitemap.xml')).text).not.toContain('draft-only');
    expect((await get(host, '/draft-only')).res.status).toBe(404);
  });

  it('URL を変えて公開すると旧URLから新URLへ 301、戻すと逆向きに転送する', async () => {
    await seedDoc(owner.ctx, siteId);
    await publish(owner.ctx, siteId);
    await runJob();
    const draft = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: draft.revision.id,
      ops: [{ op: 'update_page', pageId: 'pg_prod000001', changes: { slug: 'products/r1' } }],
    });
    await publish(owner.ctx, siteId);
    await runJob();

    const moved = await get(host, '/ring-light?utm_source=x');
    expect(moved.res.status).toBe(301);
    expect(moved.res.headers.get('location')).toBe(`http://${host}/products/r1?utm_source=x`);
    expect((await get(host, '/products/r1')).res.status).toBe(200);
    // 内部リンクも新しいURLになる
    expect((await get(host)).text).toContain('href="/products/r1"');
    const sitemap = (await get(host, '/sitemap.xml')).text;
    expect(sitemap).toContain('/products/r1<');
    expect(sitemap).not.toContain('/ring-light<');

    const { publications } = await listPublications(owner.ctx, siteId);
    await restorePublication(owner.ctx, siteId, {
      requestId: rid(),
      publicationId: publications.find((p) => p.number === 1)!.id,
    });
    expect((await get(host, '/ring-light')).res.status).toBe(200);
    const back = await get(host, '/products/r1');
    expect(back.res.status).toBe(301);
    expect(back.res.headers.get('location')).toBe(`http://${host}/ring-light`);
  });

  it('VX-A-003 再監査の固定例：日本語の /new（p）と無関係な日本語の /ko（g）・韓国語なし・以前の書き手の ko/old → p を、配信・作り直し・復元で 404、韓国語を戻すと /ko/new へ 301', async () => {
    await seedDoc(owner.ctx, siteId);
    const P = 'pg_prod000001';
    const edit = async (ops: unknown[]) => {
      const dd = await getDraft(owner.ctx, siteId);
      await applyEdit(owner.ctx, siteId, { baseRevisionId: dd.revision.id, ops });
    };
    const approveAllKorean = async () => {
      const dd = await getDraft(owner.ctx, siteId);
      await applyEdit(owner.ctx, siteId, {
        baseRevisionId: dd.revision.id,
        ops: [
          {
            op: 'set_translations',
            lang: 'ko',
            entries: Object.fromEntries(
              translatableFields(dd.document).map((f) => [
                f.key,
                {
                  v: Array.isArray(f.value) ? f.value.map((x) => `KO ${x}`) : `KO ${f.value}`,
                  s: 'approved' as const,
                  h: sourceHash(f.value),
                },
              ]),
            ),
          },
        ],
      });
    };
    const status = async (path: string) => {
      const r = await get(host, path);
      return [path, r.res.status, r.res.headers.get('location')];
    };
    const livePub = async () => (await siteRow(siteId)).publishedPublicationId!;
    const manifestOf = async (id: string) =>
      (
        await withSystem(db, (tx) =>
          tx.select().from(sitePublications).where(eq(sitePublications.id, id)),
        )
      )[0]!.manifest!;

    // 公開 #1（履歴）：韓国語を公開していた頃。p の韓国語のページは /ko/old
    await edit([{ op: 'update_page', pageId: P, changes: { slug: 'old' } }]);
    await edit([{ op: 'update_meta', changes: { languages: [{ lang: 'ko', publish: true }] } }]);
    await approveAllKorean();
    await publish(owner.ctx, siteId);
    await runJob();
    expect(await status('/ko/old')).toEqual(['/ko/old', 200, null]);

    // 公開 #2：韓国語をやめ、p を /new へ、無関係な日本語のページ g を /ko に置く
    await edit([{ op: 'update_meta', changes: { languages: [] } }]);
    await edit([
      { op: 'update_page', pageId: P, changes: { slug: 'new' } },
      {
        op: 'add_page',
        page: {
          id: 'pg_gkorea0001',
          slug: 'ko',
          title: '韓国での取り組み',
          kind: 'custom',
          sections: [
            {
              id: 'sec_gkorea001',
              type: 'text',
              props: { heading: '韓国', body: '日本語のページ' },
            },
          ],
        },
      },
    ]);
    await publish(owner.ctx, siteId);
    await runJob();
    // 以前の書き手が残した転送表にする（言語なしの ko/old → p。版の印なし）
    const legacyId = await livePub();
    await withSystem(db, (tx) =>
      tx.execute(
        sql`update site_publications set manifest = (manifest - 'redirectsVersion') || jsonb_build_object('redirects', ${JSON.stringify({ 'ko/old': P, old: P })}::jsonb) where id = ${legacyId}::uuid`,
      ),
    );
    const legacyBefore = JSON.stringify(await manifestOf(legacyId));
    resetServeCacheForTests();

    // 1) 以前の版をそのまま配信：記録で ko/old は p の韓国語のページと確かめ、韓国語なしなので 404。/ko（g）と /new は 200
    expect(await status('/ko/old')).toEqual(['/ko/old', 404, null]);
    expect(await status('/ko')).toEqual(['/ko', 200, null]);
    expect(await status('/new')).toEqual(['/new', 200, null]);
    expect(await status('/old')).toEqual(['/old', 301, `http://${host}/new`]);

    // 2) 作り直す（韓国語なし）：言語つきの保留に直り 404
    await publish(owner.ctx, siteId);
    await runJob();
    const rebuilt = await manifestOf(await livePub());
    expect(rebuilt.redirects?.['ko/old']).toBe(`ko:${P}`);
    expect(rebuilt.redirectsVersion).toBe(2);
    expect(await status('/ko/old')).toEqual(['/ko/old', 404, null]);
    expect(await status('/ko')).toEqual(['/ko', 200, null]);
    expect(await status('/new')).toEqual(['/new', 200, null]);

    // 3) 以前の版へ戻す：同じく 404・200
    const { publications } = await listPublications(owner.ctx, siteId);
    await restorePublication(owner.ctx, siteId, {
      requestId: rid(),
      publicationId: publications.find((p) => p.id === legacyId)!.id,
    });
    resetServeCacheForTests();
    expect(await status('/ko/old')).toEqual(['/ko/old', 404, null]);
    expect(await status('/ko')).toEqual(['/ko', 200, null]);
    expect(await status('/new')).toEqual(['/new', 200, null]);
    expect(await status('/old')).toEqual(['/old', 301, `http://${host}/new`]);

    // 4) 韓国語を公開し直す（g は /korea へ移す）：同じ言語の /ko/new へ 301
    await edit([{ op: 'update_page', pageId: 'pg_gkorea0001', changes: { slug: 'korea' } }]);
    await edit([{ op: 'update_meta', changes: { languages: [{ lang: 'ko', publish: true }] } }]);
    await approveAllKorean();
    await publish(owner.ctx, siteId);
    await runJob();
    expect(await status('/ko/old')).toEqual(['/ko/old', 301, `http://${host}/ko/new`]);
    expect(await status('/old')).toEqual(['/old', 301, `http://${host}/new`]);
    expect(await status('/ko/new')).toEqual(['/ko/new', 200, null]);

    // 公開済みの版（以前の書き手の転送表）は書き換えない
    expect(JSON.stringify(await manifestOf(legacyId))).toBe(legacyBefore);
  });

  it('多言語（VX-A-003）：URL を変えると /ko/旧URL は /ko/新URL へ、公開をやめた言語の旧URLは転送しない', async () => {
    await seedDoc(owner.ctx, siteId);
    // 韓国語版を公開の対象に足し、すべての項目に確認済みの訳を付ける
    let d = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: d.revision.id,
      ops: [{ op: 'update_meta', changes: { languages: [{ lang: 'ko', publish: true }] } }],
    });
    d = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: d.revision.id,
      ops: [
        {
          op: 'set_translations',
          lang: 'ko',
          entries: Object.fromEntries(
            translatableFields(d.document).map((f) => [
              f.key,
              {
                v: Array.isArray(f.value) ? f.value.map((x) => `KO ${x}`) : `KO ${f.value}`,
                s: 'approved' as const,
                h: sourceHash(f.value),
              },
            ]),
          ),
        },
      ],
    });
    await publish(owner.ctx, siteId);
    await runJob();
    expect((await get(host, '/ko/ring-light')).res.status).toBe(200);

    const moveTo = async (slug: string) => {
      const dd = await getDraft(owner.ctx, siteId);
      await applyEdit(owner.ctx, siteId, {
        baseRevisionId: dd.revision.id,
        ops: [{ op: 'update_page', pageId: 'pg_prod000001', changes: { slug } }],
      });
      await publish(owner.ctx, siteId);
      await runJob();
    };
    await moveTo('products/r1');
    const ko = await get(host, '/ko/ring-light?utm_source=x');
    expect(ko.res.status).toBe(301);
    expect(ko.res.headers.get('location')).toBe(`http://${host}/ko/products/r1?utm_source=x`);
    const ja = await get(host, '/ring-light');
    expect(ja.res.headers.get('location')).toBe(`http://${host}/products/r1`);
    // 言語のトップは転送しない（今のページ）
    expect((await get(host, '/ko')).res.status).toBe(200);
    // 新しい URL の韓国語版：hreflang・言語の切り替え・サイトマップも新しい URL
    const page = await get(host, '/ko/products/r1');
    expect(page.res.status).toBe(200);
    expect(page.text).toContain(`hreflang="ja" href="http://${host}/products/r1"`);
    expect(page.text).toContain(`hreflang="ko" href="http://${host}/ko/products/r1"`);
    expect(page.text).not.toContain('ring-light');
    const sitemap = (await get(host, '/sitemap.xml')).text;
    expect(sitemap).toContain('/ko/products/r1<');
    expect(sitemap).not.toContain('ring-light');

    // 2回目の変更：最初の URL も途中の URL も、連鎖させずに今の URL へ（同じ言語）
    await moveTo('products/ring-r1');
    for (const from of ['/ko/ring-light', '/ko/products/r1']) {
      const r = await get(host, from);
      expect([from, r.res.status, r.res.headers.get('location')]).toEqual([
        from,
        301,
        `http://${host}/ko/products/ring-r1`,
      ]);
    }

    // 韓国語版の公開をやめる：韓国語の旧URL・今の URL とも転送せず 404（日本語のページへも送らない）
    d = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: d.revision.id,
      ops: [{ op: 'update_meta', changes: { languages: [{ lang: 'ko', publish: false }] } }],
    });
    await publish(owner.ctx, siteId);
    await runJob();
    for (const from of ['/ko', '/ko/ring-light', '/ko/products/r1', '/ko/products/ring-r1']) {
      const r = await get(host, from);
      expect([from, r.res.status, r.res.headers.get('location')]).toEqual([from, 404, null]);
      expect(r.text).not.toContain('KO ');
    }
    expect((await get(host, '/ring-light')).res.headers.get('location')).toBe(
      `http://${host}/products/ring-r1`,
    );

    // 独自ドメイン（正規のホスト名）でも同じ言語へ転送する
    d = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: d.revision.id,
      ops: [{ op: 'update_meta', changes: { languages: [{ lang: 'ko', publish: true }] } }],
    });
    await publish(owner.ctx, siteId);
    await runJob();
    const custom = `www-${randomUUID().slice(0, 8)}.example.com`;
    await withSystem(db, (tx) =>
      tx.insert(siteDomains).values({
        orgId: owner.ctx.orgId,
        siteId,
        hostname: custom,
        status: 'active',
        verificationToken: 'x',
        isPrimary: true,
        certStatus: 'issued',
      }),
    );
    resetServeCacheForTests();
    const viaCustom = await get(custom, '/ko/ring-light');
    expect(viaCustom.res.status).toBe(301);
    expect(viaCustom.res.headers.get('location')).toBe(`http://${custom}/ko/products/ring-r1`);
  });

  it('公開版には、公開しない言語の訳・AI の下書き・用語集・編集の目印・管理画面への参照を含めない（P0-07）', async () => {
    await seedDoc(owner.ctx, siteId);
    let d = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: d.revision.id,
      ops: [
        { op: 'update_meta', changes: { languages: [{ lang: 'ko', publish: false }] } },
        {
          op: 'set_glossary',
          items: [{ id: 'gl_secret0001', term: '社外秘の用語ZQX', mode: 'keep' }],
        },
      ],
    });
    d = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: d.revision.id,
      ops: [
        {
          op: 'set_translations',
          lang: 'ko',
          entries: Object.fromEntries(
            translatableFields(d.document).map((f, i) => [
              f.key,
              {
                v: Array.isArray(f.value) ? f.value.map(() => '미공개KO') : '미공개KO',
                s: i % 2 ? ('approved' as const) : ('draft' as const),
                h: sourceHash(f.value),
              },
            ]),
          ),
        },
      ],
    });
    await publish(owner.ctx, siteId);
    await runJob();
    const doc = (await getDraft(owner.ctx, siteId)).document;
    const bodies: string[] = [];
    for (const p of doc.pages) {
      const r = await get(host, `/${p.slug}`);
      expect([p.slug, r.res.status]).toEqual([p.slug, 200]);
      bodies.push(r.text);
    }
    bodies.push((await get(host, '/no-such-page')).text);
    bodies.push((await get(host, '/sitemap.xml')).text);
    for (const html of bodies) {
      expect(html).not.toContain('미공개KO');
      expect(html).not.toContain('社外秘の用語ZQX');
      expect(html).not.toMatch(/data-vx-|"translations"|"glossary"|hreflang="ko"/);
      expect(html).not.toMatch(/(href|src|action)="\/(app|api|ops|share|preview)\//);
    }
    expect((await get(host, '/ko')).res.status).toBe(404);
  });

  it('公開前検査は本文と事業情報の不一致・却下された事実を知らせ、ページごとの検索情報を返す', async () => {
    await seedDoc(owner.ctx, siteId);
    const fact = await createFact(owner.ctx, siteId, {
      key: 'product.r1.power',
      category: 'offering',
      label: '消費電力',
      value: '18W',
    });
    let check = await checkDraftForPublish(owner.ctx, siteId);
    expect(check.checks.map((c) => c.code)).toContain('fact_unverified');
    await reviewFact(owner.ctx, siteId, fact.id, { status: 'verified' });
    check = await checkDraftForPublish(owner.ctx, siteId);
    expect(check.checks.find((c) => c.code === 'fact_mismatch')).toMatchObject({
      level: 'warning',
      pageId: 'pg_prod000001',
    });
    expect(check.seo.find((p) => p.path === '/ring-light')).toMatchObject({
      indexable: true,
      types: ['WebPage', 'BreadcrumbList', 'Product'],
    });
    await reviewFact(owner.ctx, siteId, fact.id, { status: 'rejected' });
    check = await checkDraftForPublish(owner.ctx, siteId);
    expect(check.canPublish).toBe(false);
    expect(await publish(owner.ctx, siteId).catch((e) => e.code)).toBe('publish_check_failed');
  });
});

describe('配信', () => {
  it('ホスト名の振り分け：未知のホストは 404、主ドメインがあれば転送、HEAD・304', async () => {
    expect((await get(`nobody.${BASE}`)).res.status).toBe(404);
    expect((await get('unknown.example.com')).res.status).toBe(404);

    await publish(owner.ctx, siteId);
    await runJob();
    const head = await get(host, '/', { method: 'HEAD' });
    expect(head.res.status).toBe(200);
    expect(await head.res.text()).toBe('');
    const etag = (await get(host)).res.headers.get('etag')!;
    expect((await get(host, '/', { headers: { 'if-none-match': etag } })).res.status).toBe(304);
    expect((await get(host, '/', { method: 'POST' })).res.status).toBe(405);
    const health = await get(host, '/_m/health');
    expect(JSON.parse(health.text)).toMatchObject({ status: 'ok', site: siteId, publication: 1 });

    // 所有確認・HTTPS 確認済みの主ドメインがあれば、そこが正規のホスト名
    const custom = `www-${randomUUID().slice(0, 8)}.example.com`;
    await withSystem(db, (tx) =>
      tx.insert(siteDomains).values({
        orgId: owner.ctx.orgId,
        siteId,
        hostname: custom,
        status: 'active',
        verificationToken: 'x',
        isPrimary: true,
        certStatus: 'issued',
      }),
    );
    const redirect = await get(host, '/?utm=1');
    expect(redirect.res.status).toBe(308);
    expect(redirect.res.headers.get('location')).toBe(`http://${custom}/?utm=1`);
    const onCustom = await get(custom);
    expect(onCustom.res.status).toBe(200);
    expect(onCustom.text).toContain(`<link rel="canonical" href="http://${custom}/">`);
    // 素材・実行ファイルはどのホスト名でも返す（転送しない）
    const script = /href="(\/_m\/r\/[^"]+\.css)"/.exec(onCustom.text)![1]!;
    expect((await get(host, script)).res.status).toBe(200);
  });

  it('DB に届かないときは、最後に引けた公開版で配信を続ける（初回なら 503）', async () => {
    await rename(owner.ctx, siteId, 'DB障害中も表示');
    await publish(owner.ctx, siteId);
    await runJob();
    expect((await get(host, '/', {}, deps({ cacheMs: 0 }))).res.status).toBe(200);
    const broken = {
      execute: () => Promise.reject(new Error('db down')),
      transaction: () => Promise.reject(new Error('db down')),
    } as unknown as ServeDeps['db'];
    const stale = await get(host, '/', {}, deps({ db: broken, cacheMs: 0 }));
    expect(stale.res.status).toBe(200);
    expect(stale.text).toContain('DB障害中も表示');
    resetServeCacheForTests();
    expect((await get(host, '/', {}, deps({ db: broken }))).res.status).toBe(503);
  });

  it('他の組織の公開版は戻せず、素材の配信は公開版の一覧に限る', async () => {
    await publish(owner.ctx, siteId);
    await runJob();
    const { publications } = await listPublications(owner.ctx, siteId);
    const other = await createOwner(db, { orgName: '別の組織' });
    const otherSite = await createSite(other.ctx, { name: '別のサイト' });
    const err = await restorePublication(other.ctx, otherSite.site.id, {
      requestId: rid(),
      publicationId: publications[0]!.id,
    }).catch((e) => e);
    expect(err).toMatchObject({ status: 404 });
    const err2 = await listPublications(other.ctx, siteId).catch((e) => e);
    expect(err2).toMatchObject({ status: 404 });
    const rows = await withOrg(db, other.ctx.orgId, (tx) =>
      tx
        .select()
        .from(sitePublications)
        .where(and(eq(sitePublications.siteId, siteId))),
    );
    expect(rows).toHaveLength(0);
  });
});

function s(r: { res: Response; text: string }): [number, boolean] {
  return [r.res.status, r.text.includes('まだ公開されていません')];
}
