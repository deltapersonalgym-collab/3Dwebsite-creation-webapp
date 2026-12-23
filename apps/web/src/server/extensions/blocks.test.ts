/**
 * 拡張のブロック（公開ページの枠）と公式の計測（GA4）の結合試験：公開版の代わりの表示、配信時の枠の
 * 差し込み（署名した文脈・CSP・ETag）、無効化・停止で代わりの表示に戻ること、公開前の確認、AI の制限。
 */
import { randomUUID } from 'node:crypto';
import { verifyBlockContext, type ExtensionManifestInput } from '@voxigon/extension-sdk';
import { createExtensionBlockSection, type SiteDocument } from '@mirai/site-schema';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { runAdminCommand } from '../admin';
import { editFixtureDoc } from '../ai/fixtures';
import { extensionBlockProblems } from '../ai/pipeline';
import { CONSENT_TEXTS, MEASURE_SCRIPT, MEASURE_SCRIPT_PATH } from '../analytics/collect';
import { siteRevisions, sites, users } from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import {
  requireOperator,
  reviewExtensionVersion,
  suspendExtensionVersion,
} from '../services/extension-review';
import {
  installExtension,
  listCatalog,
  registerExtension,
  setInstallationStatus,
  uninstallExtension,
} from '../services/extensions';
import { updateAnalyticsSettings } from '../services/insights';
import { checkDraftForPublish, requestPublish } from '../services/publications';
import { createPublishHandler } from '../services/publish-build';
import { createSite, getDraft } from '../services/sites';
import { EXT_SCRIPT, EXT_SCRIPT_PATH } from './blocks';

const { db, close } = testDb();
const BASE = 'sites.localhost';
const BLOCK_SECTION = 'sec_extblk0001';

type Owner = Awaited<ReturnType<typeof createOwner>>;
let dev: Owner;
let cust: Owner;
let op: ReturnType<typeof requireOperator>;
let ext: { id: string; slug: string; secret: string; versionId: string };
let siteId: string;
let host: string;
let seq = 0;
let clock = Date.parse('2026-12-08T03:00:00Z');

const PERMS = ['site.read', 'pages.embed'];

function manifest(over: Partial<ExtensionManifestInput> = {}): ExtensionManifestInput {
  return {
    manifestVersion: 1,
    id: `acme.calendar-block${++seq}`,
    name: '営業カレンダー',
    version: '1.0.0',
    description: '営業日と休業日を表示します',
    publisher: { name: 'Acme 株式会社' },
    engine: '^1.0.0',
    permissions: PERMS as ExtensionManifestInput['permissions'],
    settings: [{ key: 'region', label: '地域', type: 'text', default: 'tokyo' }],
    blocks: [
      {
        id: 'calendar',
        name: '営業カレンダー',
        url: 'https://blocks.acme.example/calendar?theme=light',
        height: 360,
        settings: [
          { key: 'months', label: '表示する月数', type: 'number', min: 1, max: 3, required: true },
        ],
      },
    ],
    ...over,
  };
}

beforeAll(async () => {
  dev = await createOwner(db, { orgName: 'ブロックの開発元（試験）' });
  cust = await createOwner(db, { orgName: 'ブロックを使う会社（試験）' });
  const opOwner = await createOwner(db, { orgName: '運営（試験・ブロック）' });
  await runAdminCommand(db, ['operator', 'grant', opOwner.user.email]);
  const [u] = await withSystem(db, (tx) =>
    tx.select().from(users).where(eq(users.id, opOwner.user.id)),
  );
  op = requireOperator(db, u!);
});
afterAll(async () => {
  await close();
});

beforeEach(async () => {
  resetServeCacheForTests();
  const m = manifest();
  const r = await registerExtension(dev.ctx, { manifest: m });
  await reviewExtensionVersion(op, r.version.id, { decision: 'approve' });
  ext = { id: r.extension.id, slug: m.id, secret: r.secret, versionId: r.version.id };
  const s = await createSite(cust.ctx, { name: '拡張のブロックのサイト' });
  siteId = s.site.id;
  host = `${s.site.subdomain}.${BASE}`;
});

const deps = () => ({
  db,
  storage: getStorage(),
  cacheMs: 0,
  sitesBaseDomain: BASE,
  httpsOnly: false,
  now: () => clock,
});

async function get(path = '/', headers: Record<string, string> = {}) {
  resetServeCacheForTests();
  return serveSite(new Request(`http://${host}${path}`, { headers }), host, path, deps());
}

function docWithBlock(
  opts: { fallbackText?: string; months?: number; blockId?: string } = {},
): SiteDocument {
  const doc = editFixtureDoc();
  const block = createExtensionBlockSection({
    extensionId: ext.slug,
    blockId: opts.blockId ?? 'calendar',
    name: '営業カレンダー',
    settings: opts.months === undefined ? {} : { months: opts.months },
  });
  if (block.type !== 'extension_block') throw new Error('型');
  block.id = BLOCK_SECTION;
  block.props.fallback = {
    heading: '営業日のご案内',
    text: opts.fallbackText ?? '営業日は平日 9:00〜18:00 です。',
    link: {
      label: 'お問い合わせ',
      action: { type: 'page', pageId: doc.pages.find((p) => p.slug === 'contact')!.id },
    },
  };
  doc.pages.find((p) => p.slug === '')!.sections.push(block);
  return doc;
}

async function saveDraft(doc: SiteDocument) {
  await withOrg(db, cust.ctx.orgId, async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
    const number = site!.draftRevisionNumber + 1;
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId,
        orgId: cust.ctx.orgId,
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
}

async function publish(doc: SiteDocument) {
  await saveDraft(doc);
  const draft = await getDraft(cust.ctx, siteId);
  await requestPublish(cust.ctx, siteId, {
    requestId: `req_${randomUUID()}`,
    revisionId: draft.revision.id,
  });
  await db.execute(
    sql`update jobs set run_at = now() where status = 'queued' and org_id = ${cust.ctx.orgId}::uuid and type = 'site.publish'`,
  );
  const w = new JobWorker({
    db,
    handlers: [createPublishHandler()],
    leaseMs: 5000,
    orgIds: [cust.ctx.orgId],
  });
  while (await w.runOnce()) {
    // 公開のジョブを実行する
  }
}

const install = (
  extensionId = ext.id,
  permissions = PERMS,
  settings: Record<string, unknown> = {},
) =>
  installExtension(cust.ctx, siteId, { extensionId, acceptedPermissions: permissions, settings });

function frameSrc(html: string): URL {
  const m = /<iframe class="site-ext-frame" src="([^"]+)"/.exec(html);
  if (!m) throw new Error('枠がありません');
  return new URL(m[1]!.replace(/&amp;/g, '&'));
}

describe('公開ページの拡張のブロック', () => {
  it('導入していなければ代わりの表示だけを出し、導入すると署名した文脈つきの枠を差し込む', async () => {
    await publish(docWithBlock({ months: 2 }));
    let res = await get('/');
    expect(res.status).toBe(200);
    let html = await res.text();
    expect(html).toContain(`<div class="site-ext" data-voxigon-ext="${BLOCK_SECTION}">`);
    expect(html).toContain(
      `<div class="site-ext-fallback" data-voxigon-fallback="${BLOCK_SECTION}">`,
    );
    expect(html).toContain('営業日は平日 9:00〜18:00 です。');
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain(EXT_SCRIPT_PATH);
    expect(res.headers.get('content-security-policy')).toContain("frame-src 'self';");
    const etagBefore = res.headers.get('etag');

    const { installationId } = await install();
    res = await get('/');
    html = await res.text();
    const src = frameSrc(html);
    expect(src.origin).toBe('https://blocks.acme.example');
    expect(src.searchParams.get('theme')).toBe('light');
    const ctx = verifyBlockContext(ext.secret, src.searchParams.get('vx'), { now: clock });
    expect(ctx).toMatchObject({
      installationId,
      siteId,
      blockId: 'calendar',
      sectionId: BLOCK_SECTION,
      settings: { region: 'tokyo', months: 2 },
    });
    expect(() => verifyBlockContext('vxs_other', src.searchParams.get('vx'))).toThrow();
    // 代わりの表示は HTML に残し（検索・JavaScript なし向け）、枠が動いている間は隠す
    expect(html).toContain(`data-voxigon-fallback="${BLOCK_SECTION}" hidden>`);
    expect(html).toContain('営業日は平日 9:00〜18:00 です。');
    expect(html).toMatch(
      /<iframe[^>]+sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"/,
    );
    expect(html).toMatch(/<iframe[^>]+loading="lazy"[^>]+referrerpolicy="no-referrer"/);
    expect(html).toContain('height:360px');
    expect(html).toContain(`<script src="${EXT_SCRIPT_PATH}" defer></script></body>`);
    const csp = res.headers.get('content-security-policy')!;
    expect(csp).toContain("frame-src 'self' https://blocks.acme.example;");
    expect(csp).toContain("frame-ancestors 'self'");
    const etag = res.headers.get('etag')!;
    expect(etag).not.toBe(etagBefore);

    // 304 にも同じ CSP を付ける（保存された応答の CSP が置き換わっても枠が動く）
    const again = await get('/', { 'if-none-match': etag });
    expect(again.status).toBe(304);
    expect(again.headers.get('content-security-policy')).toBe(csp);
    // 同じ日は同じ HTML・ETag、日が変わると署名を新しくする
    clock += 60_000;
    expect((await get('/')).headers.get('etag')).toBe(etag);
    clock += 86_400_000;
    expect((await get('/')).headers.get('etag')).not.toBe(etag);

    // ブロックのないページには枠も CSP の追加もない
    const contact = await get('/contact');
    expect(await contact.text()).not.toContain('<iframe');
    expect(contact.headers.get('content-security-policy')).toContain("frame-src 'self';");

    // 見守るスクリプトを配る
    const js = await get(EXT_SCRIPT_PATH);
    expect(js.headers.get('content-type')).toContain('javascript');
    expect(await js.text()).toBe(EXT_SCRIPT);
  });

  it('無効化・版の停止・削除・権限の不足では代わりの表示に戻す（ページは配信し続ける）', async () => {
    await publish(docWithBlock({ months: 1 }));
    const { installationId } = await install();
    expect(await (await get('/')).text()).toContain('<iframe');

    await setInstallationStatus(cust.ctx, siteId, installationId, { status: 'disabled' });
    let res = await get('/');
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain('<iframe');
    await setInstallationStatus(cust.ctx, siteId, installationId, { status: 'active' });
    expect(await (await get('/')).text()).toContain('<iframe');

    await suspendExtensionVersion(op, ext.versionId, { reason: '不具合の調査のため' });
    res = await get('/');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('<iframe');
    expect(html).toContain('営業日は平日 9:00〜18:00 です。');
    expect(html).not.toContain(`data-voxigon-fallback="${BLOCK_SECTION}" hidden`);

    await uninstallExtension(cust.ctx, siteId, installationId);
    expect(await (await get('/')).text()).not.toContain('<iframe');
  });

  it('保存された manifest が読めない拡張があっても、ページは代わりの表示で配信する', async () => {
    await publish(docWithBlock({ months: 1 }));
    await install();
    await withSystem(db, (tx) =>
      tx.execute(
        sql`update extension_versions set manifest = '{"broken":true}'::jsonb where id = ${ext.versionId}::uuid`,
      ),
    );
    try {
      const res = await get('/');
      expect(res.status).toBe(200);
      expect(await res.text()).not.toContain('<iframe');
      // カタログ（ほかの組織も見る）も壊さない
      const catalog = await listCatalog(cust.ctx, siteId);
      expect(catalog.some((c) => c.slug === 'voxigon.ga4')).toBe(true);
      expect(catalog.some((c) => c.slug === ext.slug)).toBe(false);
    } finally {
      await withSystem(db, (tx) =>
        tx.execute(
          sql`update extension_versions set status = 'rejected' where id = ${ext.versionId}::uuid`,
        ),
      );
    }
  });

  it('公開前の確認で、使えない拡張のブロック・空の代わりの表示・設定の誤りを知らせる（公開は止めない）', async () => {
    await saveDraft(docWithBlock({ fallbackText: '' }));
    let r = await checkDraftForPublish(cust.ctx, siteId);
    const codes = () => r.checks.filter((c) => c.sectionId === BLOCK_SECTION).map((c) => c.code);
    expect(codes()).toEqual(['extension_not_installed']);
    expect(r.canPublish).toBe(true);

    const { installationId } = await install();
    r = await checkDraftForPublish(cust.ctx, siteId);
    // months は必須
    expect(codes()).toEqual(['extension_block_settings']);
    expect(r.checks.find((c) => c.code === 'extension_block_settings')!.message).toContain(
      'months',
    );

    await saveDraft(docWithBlock({ months: 2, blockId: 'missing' }));
    r = await checkDraftForPublish(cust.ctx, siteId);
    expect(codes()).toEqual(['extension_block_missing']);

    await setInstallationStatus(cust.ctx, siteId, installationId, { status: 'disabled' });
    await saveDraft(docWithBlock({ months: 2 }));
    r = await checkDraftForPublish(cust.ctx, siteId);
    expect(codes()).toEqual(['extension_inactive']);

    const empty = docWithBlock({ months: 2 });
    const s = empty.pages.find((p) => p.slug === '')!.sections.at(-1)!;
    if (s.type === 'extension_block') s.props.fallback = { text: '' };
    await saveDraft(empty);
    r = await checkDraftForPublish(cust.ctx, siteId);
    expect(codes()).toEqual(['extension_fallback_empty', 'extension_inactive']);
    expect(r.canPublish).toBe(true);
  });

  it('AI は拡張のブロックを追加できず、拡張・ブロック・設定を変えられない（代わりの表示の文は変えられる）', () => {
    const before = docWithBlock({ months: 1 });
    const added = docWithBlock({ months: 1 });
    added.pages[1]!.sections.push({
      ...createExtensionBlockSection({ extensionId: ext.slug, blockId: 'calendar', name: 'x' }),
      id: 'sec_extblk0002',
    });
    expect(extensionBlockProblems(before, added)[0]).toContain('追加できません');

    const changed = structuredClone(before);
    const s = changed.pages.find((p) => p.slug === '')!.sections.at(-1)!;
    if (s.type !== 'extension_block') throw new Error('型');
    s.props.settings = { months: 3 };
    expect(extensionBlockProblems(before, changed)[0]).toContain('変えられません');

    const text = structuredClone(before);
    const t = text.pages.find((p) => p.slug === '')!.sections.at(-1)!;
    if (t.type !== 'extension_block') throw new Error('型');
    t.props.fallback.text = '営業日は平日です。';
    expect(extensionBlockProblems(before, text)).toEqual([]);
    const removed = structuredClone(before);
    removed.pages.find((p) => p.slug === '')!.sections.pop();
    expect(extensionBlockProblems(before, removed)).toEqual([]);
  });
});

describe('公式の拡張：Google アナリティクス 4', () => {
  it('同意した訪問者にだけ GA4 を読み込むタグと CSP を付け、計測の方式が変われば付けない', async () => {
    await publish(editFixtureDoc());
    await updateAnalyticsSettings(cust.ctx, siteId, { mode: 'consent_required' });
    let res = await get('/');
    let html = await res.text();
    expect(html).toContain(
      `<script src="${MEASURE_SCRIPT_PATH}" data-mode="consent_required" defer></script>`,
    );
    expect(res.headers.get('content-security-policy')).not.toContain('googletagmanager');

    const ga = (await listCatalog(cust.ctx, siteId)).find((c) => c.slug === 'voxigon.ga4')!;
    await installExtension(cust.ctx, siteId, {
      extensionId: ga.extensionId,
      acceptedPermissions: ['pages.measure'],
      settings: { measurementId: 'G-TEST12345' },
    });
    res = await get('/');
    html = await res.text();
    expect(html).toContain(
      `<script src="${MEASURE_SCRIPT_PATH}" data-mode="consent_required" data-ga4="G-TEST12345" defer></script>`,
    );
    const csp = res.headers.get('content-security-policy')!;
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' https://*.googletagmanager.com");
    expect(csp).toContain("connect-src 'self' data: blob: https://*.google-analytics.com");
    // 404 ページには計測を入れない
    const nf = await get('/no-such-page');
    expect(await nf.text()).not.toContain('data-ga4');

    // 同意の前には読み込まず、Cookie を使うことを同意の文で示し、Cookie なしの集計の同意とは別に保存する
    expect(MEASURE_SCRIPT).toContain("var KEY = 'voxigon-measure-consent' + (ga4 ? '.ga4' : '');");
    for (const texts of Object.values(CONSENT_TEXTS)) {
      expect(texts.askGoogle).toMatch(/Google.*(Cookie|cookies|쿠키)/);
      expect(MEASURE_SCRIPT).toContain(texts.askGoogle);
    }
    expect(MEASURE_SCRIPT).toMatch(/if \(v === 'granted'\) \{ send\(\); loadGa4\(\); \}/);
    expect(MEASURE_SCRIPT).toContain('if (!ga4 || optedOut() || window.__voxigonGa4) return;');

    await updateAnalyticsSettings(cust.ctx, siteId, { mode: 'anonymous' });
    res = await get('/');
    html = await res.text();
    expect(html).not.toContain('data-ga4');
    expect(res.headers.get('content-security-policy')).not.toContain('googletagmanager');
  });
});
