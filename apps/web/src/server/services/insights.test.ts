import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SiteDocument } from '@mirai/site-schema';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc } from '../ai/fixtures';
import {
  MAX_REFERRERS,
  MEASURE_SCRIPT_PATH,
  resetCollectLimitsForTests,
} from '../analytics/collect';
import { resetConfigForTests } from '../config';
import { signToken } from '../crypto/secrets';
import {
  formDeliveries,
  formSubmissions,
  jobs,
  siteRevisions,
  sites,
  siteSearchConnections,
  siteSearchDaily,
} from '../db/schema';
import { withOrg } from '../db/tenant';
import { enqueueJob } from '../jobs/queue';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import {
  getSearchProvider,
  googleProvider,
  SearchProviderError,
  setSearchProviderForTests,
} from '../search/provider';
import { getStorage } from '../storage';
import type { OrgContext } from './context';
import { applyProposal, getInsights, updateAnalyticsSettings } from './insights';
import { requestPublish } from './publications';
import { createPublishHandler } from './publish-build';
import {
  chooseSearchProperty,
  completeSearchConnect,
  disconnectSearch,
  listSearchProperties,
  searchSyncHandler,
  startSearchConnect,
} from './search-console';
import { getDraft, listRevisions } from './sites';
import { createSite } from './sites';

const { db, close } = testDb();
const BASE = 'sites.localhost';

let owner: Awaited<ReturnType<typeof createOwner>>;
let siteId: string;
let host: string;
let ipSeq = 0;

beforeAll(async () => {
  owner = await createOwner(db, { orgName: '成果の計測（試験）' });
});
afterAll(close);
beforeEach(async () => {
  resetServeCacheForTests();
  resetCollectLimitsForTests();
  const s = await createSite(owner.ctx, { name: '成果の確認' });
  siteId = s.site.id;
  host = `${s.site.subdomain}.${BASE}`;
  await seedDoc();
  await publishDraft();
});

const deps = () => ({
  db,
  storage: getStorage(),
  cacheMs: 0,
  sitesBaseDomain: BASE,
  httpsOnly: false,
  now: Date.now,
});

async function get(path: string, headers: Record<string, string> = {}) {
  resetServeCacheForTests();
  return serveSite(new Request(`http://${host}${path}`, { headers }), host, path, deps());
}

/** 公開ページの計測スクリプトが送るのと同じ形で、閲覧を1件送る */
async function beacon(
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Promise<number> {
  resetServeCacheForTests();
  const req = new Request(`http://${host}/_m/e`, {
    method: 'POST',
    headers: {
      'content-type': 'text/plain',
      'user-agent': 'Mozilla/5.0 (iPhone) Safari',
      'x-forwarded-for': `198.51.100.${(ipSeq++ % 250) + 1}`,
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const res = await serveSite(req, host, '/_m/e', deps());
  return res.status;
}

/** 会社概要（導線なし）を足した設計 */
function fixture(): SiteDocument {
  const d = editFixtureDoc();
  d.pages.push({
    id: 'pg_comp000001',
    slug: 'company',
    title: '会社概要',
    kind: 'about',
    sections: [
      { id: 'sec_comp000001', type: 'text', props: { body: '1998年創業の照明メーカーです。' } },
    ],
  } as SiteDocument['pages'][number]);
  return d;
}

async function seedDoc() {
  const doc = fixture();
  await withOrg(db, owner.ctx.orgId, async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
    const number = site!.draftRevisionNumber + 1;
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId,
        orgId: owner.ctx.orgId,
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

async function runJobs(types: string[]) {
  await db.execute(
    sql`update jobs set run_at = now() where status = 'queued' and org_id = ${owner.ctx.orgId}::uuid and type = any(${`{${types.join(',')}}`}::text[])`,
  );
  const w = new JobWorker({
    db,
    handlers: [createPublishHandler(), searchSyncHandler].filter((h) => types.includes(h.type)),
    leaseMs: 5000,
    orgIds: [owner.ctx.orgId],
  });
  while (await w.runOnce()) {
    // 積まれたジョブを順に実行する
  }
}

async function publishDraft() {
  const draft = await getDraft(owner.ctx, siteId);
  await requestPublish(owner.ctx, siteId, {
    requestId: `req_${randomUUID()}`,
    revisionId: draft.revision.id,
  });
  await runJobs(['site.publish']);
}

describe('閲覧の集計（Cookie なし・同意の設定に従う）', () => {
  it('計測しない設定では、スクリプトを入れず送信も数えない（未接続）', async () => {
    const html = await (await get('/')).text();
    expect(html).not.toContain('/_m/m-');
    expect(await beacon({ p: '/', r: '', w: 400, c: 1 })).toBe(204);
    const v = await getInsights(owner.ctx, siteId, 28);
    expect(v.analytics.state).toBe('not_connected');
    expect(v.analytics.pageviews).toBe(0);
  });

  it('同意が必要な設定では、同意後の送信だけを数える。再公開せずに切り替わる', async () => {
    const before = await get('/ring-light');
    const etagBefore = before.headers.get('etag');
    await updateAnalyticsSettings(owner.ctx, siteId, { mode: 'consent_required' });
    const res = await get('/ring-light');
    expect(res.headers.get('etag')).not.toBe(etagBefore);
    const html = await res.text();
    expect(html).toContain(
      `<script src="${MEASURE_SCRIPT_PATH}" data-mode="consent_required" defer></script></body>`,
    );
    expect(html).not.toMatch(/<script>(?!<)/); // インラインのスクリプトはない
    // 404 ページには入れない
    expect(await (await get('/nope')).text()).not.toContain('/_m/m-');

    const js = await get(MEASURE_SCRIPT_PATH);
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toContain('javascript');
    expect(js.headers.get('cache-control')).toContain('immutable');
    const script = await js.text();
    expect(script).toContain('globalPrivacyControl');
    expect(script).not.toMatch(/document\.cookie/);

    let v = await getInsights(owner.ctx, siteId, 28);
    expect(v.analytics.state).toBe('no_data');
    expect(v.analytics.since).not.toBeNull();

    expect(await beacon({ p: '/ring-light', r: 'www.google.co.jp', w: 390, c: 0 })).toBe(204);
    v = await getInsights(owner.ctx, siteId, 28);
    expect(v.analytics.pageviews).toBe(0);
    await beacon({ p: '/ring-light', r: 'www.google.co.jp', w: 390, c: 1 });
    v = await getInsights(owner.ctx, siteId, 28);
    expect(v.analytics.state).toBe('measured');
    expect(v.analytics.pageviews).toBe(1);
  });

  it('期間の最初の日の0時から最後の日の終わりまで（日本時間）に届いた問い合わせを数える', async () => {
    const { period } = await getInsights(owner.ctx, siteId, 7);
    const dayAfter = (day: string, n: number) =>
      new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const outside = [
      `${dayAfter(period.start, -1)}T23:59:59.999999+09:00`,
      `${dayAfter(period.end, 1)}T00:00:00+09:00`,
    ];
    const inside = [`${period.start}T00:00:00+09:00`, `${period.end}T23:59:59.999999+09:00`];
    await withOrg(db, owner.ctx.orgId, async (tx) => {
      for (const at of [...outside, ...inside]) {
        const scope = { orgId: owner.ctx.orgId, siteId };
        const [submission] = await tx
          .insert(formSubmissions)
          .values({
            ...scope,
            sectionId: 'sec_form000001',
            pageSlug: '',
            formHeading: '-',
            purpose: 'inquiry',
            fields: [],
            dedupeKey: at,
            createdAt: sql`${at}::timestamptz`,
          })
          .returning();
        await tx.insert(formDeliveries).values({
          ...scope,
          submissionId: submission!.id,
          channel: 'webhook',
          target: 'crm.example.test',
          status: 'sent',
        });
      }
    });
    const { forms } = await getInsights(owner.ctx, siteId, 7);
    expect(forms.submissions).toBe(2);
    expect(forms.deliveries).toMatchObject({ total: 2, sent: 2 });
  });

  it('流入元・ページ・端末ごとに数え、追跡拒否・ボット・公開版にないページは数えない', async () => {
    await updateAnalyticsSettings(owner.ctx, siteId, { mode: 'anonymous' });
    await beacon({ p: '/', r: 'www.google.co.jp', w: 390 });
    await beacon({ p: '/ring-light', r: '(self)', w: 390 });
    await beacon({ p: '/', r: 't.co', w: 1280 });
    await beacon({ p: '/company', r: '', u: 'newsletter', w: 1280 });
    await beacon({ p: '/%E3%81%82', r: '', w: 1280 }); // 公開版にないページ
    await beacon({ p: '/', r: '', w: 1280 }, { 'sec-gpc': '1' });
    await beacon({ p: '/', r: '', w: 1280 }, { dnt: '1' });
    await beacon({ p: '/', r: '', w: 1280 }, { 'user-agent': 'Googlebot/2.1' });
    expect(await beacon({ p: 1 })).toBe(204);

    const v = await getInsights(owner.ctx, siteId, 7);
    expect(v.analytics.pageviews).toBe(4);
    expect(v.analytics.entrances).toBe(3);
    expect(Object.fromEntries(v.analytics.bySource.map((s) => [s.source, s.entrances]))).toEqual({
      search: 1,
      social: 1,
      campaign: 1,
    });
    // 表示名は公開版の title（トップはサイト名）
    expect(v.analytics.byPage.find((p) => p.path === '/')).toMatchObject({
      title: 'ヒカリ照明（架空）',
      pageviews: 2,
      entrances: 2,
    });
    expect(Object.fromEntries(v.analytics.byDevice.map((d) => [d.device, d.pageviews]))).toEqual({
      mobile: 2,
      desktop: 2,
    });
    // 保存しているのは件数だけ（IP・ブラウザーの情報・パス以外の値はない）
    const rows = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.execute(sql`select * from site_analytics_daily where site_id = ${siteId}::uuid`),
    );
    for (const r of rows.rows) {
      expect(Object.keys(r).sort()).toEqual(
        [
          'day',
          'device',
          'entrances',
          'org_id',
          'pageviews',
          'path',
          'ref_host',
          'site_id',
          'source',
        ].sort(),
      );
    }
  });

  it('同じ訪問元からの大量の送信は数えない', async () => {
    await updateAnalyticsSettings(owner.ctx, siteId, { mode: 'anonymous' });
    for (let i = 0; i < 130; i++)
      await beacon({ p: '/', r: '', w: 1280 }, { 'x-forwarded-for': '203.0.113.9' });
    const v = await getInsights(owner.ctx, siteId, 7);
    expect(v.analytics.pageviews).toBe(120);
  });

  it('counts a limited number of referring sites a day by name, and the rest as one', async () => {
    await updateAnalyticsSettings(owner.ctx, siteId, { mode: 'anonymous' });
    const names = async () => {
      const { rows } = await withOrg(db, owner.ctx.orgId, (tx) =>
        tx.execute<{ name: string; source: string; path: string; n: number }>(sql`
          select ref_host as name, source, path, entrances as n
          from site_analytics_daily where site_id = ${siteId}::uuid order by ref_host, source, path
        `),
      );
      return rows.filter((r) => !r.name.startsWith('made-up-'));
    };
    // Whoever sends page views can think of any number of names
    await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.execute(sql`
        insert into site_analytics_daily
          (org_id, site_id, day, path, source, ref_host, device, pageviews, entrances)
        select ${owner.ctx.orgId}::uuid, ${siteId}::uuid, (now() at time zone 'Asia/Tokyo')::date,
               '/', 'referral', 'made-up-' || i || '.example', 'desktop', i, i
        from generate_series(1, ${MAX_REFERRERS - 1}::int) i
      `),
    );
    await beacon({ p: '/', r: 'news.example.jp', w: 1280 });
    await beacon({ p: '/', r: 'one-too-many.example', w: 1280 });
    await beacon({ p: '/', r: 'and-another.example', w: 1280 });
    await beacon({ p: '/', r: '', u: 'made_up_campaign', w: 1280 });
    // What has a name already keeps it, on other pages too. Visits without one are not concerned
    await beacon({ p: '/ring-light', r: 'news.example.jp', w: 390 });
    await beacon({ p: '/', r: 'news.example.jp', w: 1280 });
    await beacon({ p: '/', r: '', w: 1280 });
    expect(await names()).toEqual([
      { name: '', source: 'direct', path: '/', n: 1 },
      { name: '(other)', source: 'campaign', path: '/', n: 1 },
      { name: '(other)', source: 'referral', path: '/', n: 2 },
      { name: 'news.example.jp', source: 'referral', path: '/', n: 2 },
      { name: 'news.example.jp', source: 'referral', path: '/ring-light', n: 1 },
    ]);

    // The screen has the first ten and the sum of the others, and says so in its language
    const { analytics } = await getInsights(owner.ctx, siteId, 7);
    expect(analytics.byReferrer).toHaveLength(11);
    expect(analytics.byReferrer[0]).toMatchObject({
      host: `made-up-${MAX_REFERRERS - 1}.example`,
      entrances: MAX_REFERRERS - 1,
    });
    const listed = analytics.byReferrer.reduce((sum, r) => sum + r.entrances, 0);
    expect(analytics.byReferrer.at(-1)).toMatchObject({ host: null });
    expect(listed).toBe(analytics.entrances - 1);
  });

  it('方式を変えられるのは analytics.manage を持つ所有者・管理者だけ', async () => {
    const editor: OrgContext = { ...owner.ctx, role: 'editor' };
    await expect(
      updateAnalyticsSettings(editor, siteId, { mode: 'anonymous' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      updateAnalyticsSettings(owner.ctx, siteId, { mode: 'everyone' }),
    ).rejects.toThrow();
  });
});

describe('フォームの完了', () => {
  it('公開中のフォームがあれば、送信がなくても「データなし」（未接続と区別する）', async () => {
    const v = await getInsights(owner.ctx, siteId, 28);
    expect(v.forms.state).toBe('no_data');
    expect(v.search.state).toBe('not_connected');
    expect(v.search.dataState).toBe('not_connected');
  });
});

describe('検索データ（模擬の Search Console）', () => {
  async function connect(userId = owner.user.id) {
    const { authorizeUrl } = await startSearchConnect(owner.ctx, siteId);
    const u = new URL(authorizeUrl);
    expect(u.pathname).toBe('/api/v1/integrations/search-console/callback');
    return completeSearchConnect(db, userId, {
      code: u.searchParams.get('code'),
      state: u.searchParams.get('state'),
      error: null,
    });
  }

  it('接続 → 許可済みプロパティの選択 → 取り込みで「模擬データ」と表示し、根拠つきの改善案を出す', async () => {
    const back = await connect();
    // 戻り先は組織のスラッグを含む成果画面（RLS のもとでも組織を読めること）
    expect(back).toBe(`/app/${owner.org.slug}/sites/${siteId}/insights?search=choose`);
    let v = await getInsights(owner.ctx, siteId, 28);
    expect(v.search.state).toBe('pending_property');
    expect(v.search.dataState).toBe('not_connected');

    const props = await listSearchProperties(owner.ctx, siteId);
    expect(props[0]).toMatchObject({ siteUrl: `sc-domain:${host}`, matchesSite: true });
    expect(props.find((p) => p.siteUrl === 'sc-domain:unrelated.example')!.matchesSite).toBe(false);
    await expect(
      chooseSearchProperty(owner.ctx, siteId, 'sc-domain:attacker.example'),
    ).rejects.toMatchObject({ code: 'search_property_not_allowed' });

    await chooseSearchProperty(owner.ctx, siteId, `sc-domain:${host}`);
    v = await getInsights(owner.ctx, siteId, 28);
    expect(v.search.dataState).toBe('no_data');
    await runJobs(['search.sync']);

    v = await getInsights(owner.ctx, siteId, 28);
    expect(v.search.state).toBe('connected');
    expect(v.search.dataState).toBe('measured');
    expect(v.search.simulated).toBe(true);
    expect(v.search.impressions).toBeGreaterThan(0);
    expect(v.search.topQueries.length).toBeGreaterThan(0);
    const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(siteSearchDaily).where(eq(siteSearchDaily.siteId, siteId)).limit(1),
    );
    expect(row!.simulated).toBe(true);
    // 更新用の鍵は暗号化して保存する
    const [conn] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(siteSearchConnections).where(eq(siteSearchConnections.siteId, siteId)),
    );
    expect(conn!.refreshTokenEnc).toMatch(/^v1\./);
    expect(conn!.refreshTokenEnc).not.toContain('simulated-refresh');

    const ctr = v.proposals.find((p) => p.kind === 'search_ctr');
    expect(ctr).toBeDefined();
    expect(ctr!.simulated).toBe(true);
    expect(ctr!.period).toEqual({ start: v.period.start, end: v.period.end });
    expect(ctr!.evidence.every((e) => e.source === 'search_console' && e.simulated)).toBe(true);

    // 書き換えた文面で下書きに適用（版として残る）
    const draft = await getDraft(owner.ctx, siteId);
    await expect(
      applyProposal(owner.ctx, siteId, {
        proposalId: ctr!.id,
        days: 28,
        baseRevisionId: draft.revision.id,
      }),
    ).rejects.toMatchObject({ code: 'proposal_unchanged' });
    const r = await applyProposal(owner.ctx, siteId, {
      proposalId: ctr!.id,
      days: 28,
      baseRevisionId: draft.revision.id,
      title: `${ctr!.pageTitle}｜撮影・配信用の調光LEDライト`,
    });
    expect(r.revision.source).toBe('insight');
    const after = await getDraft(owner.ctx, siteId);
    expect(after.document.pages.find((p) => p.id === ctr!.pageId)!.seo?.title).toBe(
      `${ctr!.pageTitle}｜撮影・配信用の調光LEDライト`,
    );
    const revs = await listRevisions(owner.ctx, siteId);
    expect(revs.revisions[0]).toMatchObject({ source: 'insight' });

    // 切断するとデータも消え、未接続に戻る
    await disconnectSearch(owner.ctx, siteId);
    v = await getInsights(owner.ctx, siteId, 28);
    expect(v.search.state).toBe('not_connected');
    const left = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(siteSearchDaily).where(eq(siteSearchDaily.siteId, siteId)),
    );
    expect(left).toHaveLength(0);
  });

  it('別の利用者・期限切れ・改ざんした手続きでは接続しない', async () => {
    const other = await createOwner(db, { orgName: '別の組織' });
    await expect(connect(other.user.id)).rejects.toMatchObject({ code: 'search_state_user' });
    const expired = signToken('search-oauth', {
      o: owner.ctx.orgId,
      s: siteId,
      u: owner.user.id,
      e: Math.floor(Date.now() / 1000) - 1,
    });
    await expect(
      completeSearchConnect(db, owner.user.id, {
        code: 'simulated-x',
        state: expired,
        error: null,
      }),
    ).rejects.toMatchObject({ code: 'search_state_expired' });
    await expect(
      completeSearchConnect(db, owner.user.id, { code: 'simulated-x', state: 'x.y', error: null }),
    ).rejects.toMatchObject({ code: 'search_state_invalid' });
    // 同意画面で拒否されたら、結果を画面に伝える
    const { authorizeUrl } = await startSearchConnect(owner.ctx, siteId);
    const state = new URL(authorizeUrl).searchParams.get('state');
    expect(
      await completeSearchConnect(db, owner.user.id, { code: null, state, error: 'access_denied' }),
    ).toMatch(/search=denied$/);
    const editor: OrgContext = { ...owner.ctx, role: 'editor' };
    await expect(startSearchConnect(editor, siteId)).rejects.toMatchObject({ status: 403 });
  });

  it('認可が取り消されたら取り込みを止め、接続し直すよう示す', async () => {
    await connect();
    await chooseSearchProperty(owner.ctx, siteId, `sc-domain:${host}`);
    await withOrg(db, owner.ctx.orgId, async (tx) => {
      const { sealSecret } = await import('../crypto/secrets');
      await tx
        .update(siteSearchConnections)
        .set({ refreshTokenEnc: sealSecret('simulated-revoked') })
        .where(eq(siteSearchConnections.siteId, siteId));
    });
    await runJobs(['search.sync']);
    const v = await getInsights(owner.ctx, siteId, 28);
    expect(v.search.state).toBe('error');
    expect(v.search.dataState).toBe('not_connected');
    expect(v.search.error?.code).toBe('search_auth');
  });

  describe('something else happens while the data is being fetched', () => {
    afterEach(() => setSearchProviderForTests(null));
    const rows = () =>
      withOrg(db, owner.ctx.orgId, (tx) =>
        tx.select().from(siteSearchDaily).where(eq(siteSearchDaily.siteId, siteId)),
      );
    const syncJobs = () =>
      withOrg(db, owner.ctx.orgId, (tx) =>
        tx
          .select()
          .from(jobs)
          .where(and(eq(jobs.type, 'search.sync'), sql`${jobs.payload}->>'siteId' = ${siteId}`)),
      );
    /** The answers of the provider wait until `then` is done. */
    const answerAfter = (then: () => Promise<unknown>) => {
      const real = getSearchProvider()!;
      let done: Promise<unknown> | undefined;
      setSearchProviderForTests({
        ...real,
        query: async (...args) => {
          await (done ??= then());
          return real.query(...args);
        },
      });
    };

    it('two fetches of a site at the same moment both succeed, and every day counts once', async () => {
      await connect();
      await chooseSearchProperty(owner.ctx, siteId, `sc-domain:${host}`);
      await runJobs(['search.sync']);
      const once = await rows();
      expect(once.length).toBeGreaterThan(0);

      // Both have their answers before either of them writes
      let waiting = 0;
      let go = () => {};
      const both = new Promise<void>((ok) => (go = ok));
      const real = getSearchProvider()!;
      setSearchProviderForTests({
        ...real,
        query: async (...args) => {
          if (args[3] === 'query' && ++waiting === 2) go();
          if (args[3] === 'query') await both;
          return real.query(...args);
        },
      });
      await withOrg(db, owner.ctx.orgId, async (tx) => {
        for (const n of [1, 2])
          await enqueueJob(tx, {
            type: 'search.sync',
            orgId: owner.ctx.orgId,
            payload: { siteId },
            idempotencyKey: `twice:${siteId}:${n}`,
          });
      });
      await Promise.all([runJobs(['search.sync']), runJobs(['search.sync'])]);
      expect((await syncJobs()).map((j) => [j.status, j.attempts, j.lastError])).toEqual(
        Array(3).fill(['succeeded', 1, null]),
      );
      expect(await rows()).toHaveLength(once.length);
    });

    it('nothing is kept of a site that was disconnected meanwhile', async () => {
      await connect();
      await chooseSearchProperty(owner.ctx, siteId, `sc-domain:${host}`);
      answerAfter(() => disconnectSearch(owner.ctx, siteId));
      await runJobs(['search.sync']);
      expect(await rows()).toEqual([]);
      expect((await syncJobs())[0]).toMatchObject({
        status: 'succeeded',
        result: { skipped: 'connection_changed' },
      });
    });

    it('nor of a property that is not the chosen one any more', async () => {
      await connect();
      const [first, second] = (await listSearchProperties(owner.ctx, siteId)).map((p) => p.siteUrl);
      await chooseSearchProperty(owner.ctx, siteId, first!);
      answerAfter(() => chooseSearchProperty(owner.ctx, siteId, second!));
      await runJobs(['search.sync']);
      const results = (await syncJobs()).map((j) => j.result as Record<string, unknown>);
      expect(results).toHaveLength(2);
      expect(results.filter((r) => r.skipped === 'connection_changed')).toHaveLength(1);
      expect((await rows()).length).toBeGreaterThan(0);
    });

    it('and a refusal of the old key is no error of the new connection', async () => {
      await connect();
      await chooseSearchProperty(owner.ctx, siteId, `sc-domain:${host}`);
      const real = getSearchProvider()!;
      setSearchProviderForTests({
        ...real,
        query: async () => {
          setSearchProviderForTests(null);
          await connect();
          throw new SearchProviderError('revoked', 'search_auth', false);
        },
      });
      await runJobs(['search.sync']);
      const v = await getInsights(owner.ctx, siteId, 28);
      expect(v.search.state).toBe('pending_property');
      expect(v.search.error ?? null).toBeNull();
    });
  });
});

describe('改善案の適用', () => {
  it('流入の多い導線のないページにボタンを足す。データが変われば古い案は適用できない', async () => {
    await updateAnalyticsSettings(owner.ctx, siteId, { mode: 'anonymous' });
    for (let i = 0; i < 20; i++) await beacon({ p: '/company', r: 'www.google.co.jp', w: 390 });
    const v = await getInsights(owner.ctx, siteId, 7);
    const p = v.proposals.find((x) => x.kind === 'cta_missing')!;
    expect(p.pageTitle).toBe('会社概要');
    expect(p.evidence[0]).toMatchObject({
      value: '20',
      source: 'site_analytics',
      simulated: false,
    });
    const draft = await getDraft(owner.ctx, siteId);
    await expect(
      applyProposal(owner.ctx, siteId, {
        proposalId: 'f'.repeat(16),
        days: 7,
        baseRevisionId: draft.revision.id,
      }),
    ).rejects.toMatchObject({ code: 'proposal_outdated' });
    const viewer: OrgContext = { ...owner.ctx, role: 'viewer' };
    await expect(
      applyProposal(viewer, siteId, {
        proposalId: p.id,
        days: 7,
        baseRevisionId: draft.revision.id,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await applyProposal(owner.ctx, siteId, {
      proposalId: p.id,
      days: 7,
      baseRevisionId: draft.revision.id,
    });
    const after = await getDraft(owner.ctx, siteId);
    expect(after.document.pages.find((x) => x.slug === 'company')!.sections.at(-1)!.type).toBe(
      'cta',
    );
    // 適用後は導線があるので、同じ案は出ない
    const again = await getInsights(owner.ctx, siteId, 7);
    expect(again.proposals.some((x) => x.kind === 'cta_missing')).toBe(false);
  });
});

describe('Google の Search Console（API の形を模擬のサーバーで確かめる）', () => {
  let server: http.Server;
  let url = '';
  const seen: { path: string; auth?: string; body: string }[] = [];
  let mode: 'ok' | 'invalid_grant' | 'forbidden' | 'error' = 'ok';
  const saved = { ...process.env };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        seen.push({ path: req.url ?? '', auth: req.headers.authorization, body });
        const json = (status: number, v: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(v));
        };
        if (req.url === '/token') {
          const p = new URLSearchParams(body);
          if (mode === 'invalid_grant') return json(400, { error: 'invalid_grant' });
          if (p.get('grant_type') === 'authorization_code')
            return json(200, {
              access_token: 'at-1',
              refresh_token: 'rt-1',
              scope: 'https://www.googleapis.com/auth/webmasters.readonly',
            });
          return json(200, { access_token: 'at-2' });
        }
        if (req.url?.startsWith('/revoke')) return json(200, {});
        if (req.url === '/api/sites') {
          if (mode === 'forbidden') return json(403, { error: { message: 'denied' } });
          return json(200, {
            siteEntry: [
              { siteUrl: 'sc-domain:example.co.jp', permissionLevel: 'siteOwner' },
              { siteUrl: 'https://other.example/', permissionLevel: 'siteUnverifiedUser' },
            ],
          });
        }
        if (req.url?.startsWith('/api/sites/sc-domain%3Aexample.co.jp/searchAnalytics/query')) {
          if (mode === 'error') return json(503, { error: { message: 'backend' } });
          const q = JSON.parse(body) as { dimensions: string[] };
          return json(200, {
            rows:
              q.dimensions[1] === 'page'
                ? [
                    {
                      keys: ['2026-12-01', 'https://example.co.jp/%E8%A3%BD%E5%93%81'],
                      clicks: 3,
                      impressions: 120,
                      ctr: 0.025,
                      position: 4.5,
                    },
                  ]
                : [
                    {
                      keys: ['2026-12-01', 'リングライト'],
                      clicks: 2,
                      impressions: 80,
                      ctr: 0.025,
                      position: 3.1,
                    },
                  ],
          });
        }
        json(404, {});
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const a = server.address();
    url = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
    Object.assign(process.env, {
      SEARCH_CONSOLE_DRIVER: 'google',
      GOOGLE_OAUTH_CLIENT_ID: 'client-1',
      GOOGLE_OAUTH_CLIENT_SECRET: 'secret-1',
      GOOGLE_OAUTH_AUTH_URL: `${url}/auth`,
      GOOGLE_OAUTH_TOKEN_URL: `${url}/token`,
      GOOGLE_OAUTH_REVOKE_URL: `${url}/revoke`,
      GOOGLE_SEARCH_CONSOLE_API: `${url}/api`,
    });
    resetConfigForTests();
  });
  afterEach(() => {
    mode = 'ok';
    seen.length = 0;
  });
  afterAll(async () => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    resetConfigForTests();
    setSearchProviderForTests(null);
    await new Promise((r) => server.close(r));
  });

  it('同意画面は読み取り専用の権限・オフラインで要求し、コードを更新用の鍵に交換し、外すときは取り消す', async () => {
    const g = googleProvider();
    const u = new URL(g.authorizeUrl('st', 'https://app.example/cb'));
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      client_id: 'client-1',
      redirect_uri: 'https://app.example/cb',
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/webmasters.readonly',
      access_type: 'offline',
      prompt: 'consent',
      state: 'st',
    });
    expect(await g.exchangeCode('code-1', 'https://app.example/cb')).toEqual({
      refreshToken: 'rt-1',
    });
    const form = new URLSearchParams(seen[0]!.body);
    expect(Object.fromEntries(form)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-1',
      redirect_uri: 'https://app.example/cb',
      client_id: 'client-1',
      client_secret: 'secret-1',
    });
    // 接続を外すときは、更新用の鍵で Google 側の認可も取り消す
    await g.revoke('rt-1');
    expect(seen.at(-1)).toMatchObject({ path: '/revoke?token=rt-1' });
  });

  it('許可済みプロパティだけを返し、日別のページ・検索語を取り込む（URL はパスにする）', async () => {
    const g = googleProvider();
    const ctx = { hosts: ['example.co.jp'], pages: [] };
    const props = await g.listProperties('rt-1', ctx);
    expect(props).toEqual([{ siteUrl: 'sc-domain:example.co.jp', permissionLevel: 'siteOwner' }]);
    expect(seen.find((s) => s.path === '/api/sites')!.auth).toBe('Bearer at-2');
    const range = { startDate: '2026-11-01', endDate: '2026-12-07' };
    const pages = await g.query('rt-1', 'sc-domain:example.co.jp', range, 'page', ctx);
    expect(pages).toEqual([
      { date: '2026-12-01', key: '/製品', clicks: 3, impressions: 120, position: 4.5 },
    ]);
    const queries = await g.query('rt-1', 'sc-domain:example.co.jp', range, 'query', ctx);
    expect(queries[0]).toMatchObject({ key: 'リングライト', impressions: 80 });
    const q = JSON.parse(seen.filter((s) => s.path.includes('searchAnalytics')).at(-1)!.body);
    expect(q).toMatchObject({ ...range, dimensions: ['date', 'query'], startRow: 0 });
  });

  it('認可の取り消し・権限なし・一時的な障害を区別する', async () => {
    const g = googleProvider();
    const ctx = { hosts: [], pages: [] };
    mode = 'invalid_grant';
    await expect(g.listProperties('rt-1', ctx)).rejects.toMatchObject({
      code: 'search_auth',
      retryable: false,
    });
    mode = 'forbidden';
    await expect(g.listProperties('rt-1', ctx)).rejects.toMatchObject({ code: 'search_forbidden' });
    mode = 'error';
    const err = await g
      .query('rt-1', 'sc-domain:example.co.jp', { startDate: 'a', endDate: 'b' }, 'page', ctx)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SearchProviderError);
    expect(err).toMatchObject({ code: 'search_http', retryable: true });
  });
});
