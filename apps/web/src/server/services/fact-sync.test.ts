import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc } from '../ai/fixtures';
import { siteRevisions, sites } from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import type { OrgContext } from './context';
import {
  approveFactSync,
  dismissFactSync,
  listFactSyncs,
  planSync,
  reviewFactAndSync,
  revertFactSync,
  updateFactSyncSettings,
} from './fact-sync';
import { createFact, updateFact } from './facts';
import { listPublications, requestPublish } from './publications';
import { createPublishHandler } from './publish-build';
import { applyEdit, createSite, getDraft } from './sites';

const { db, close } = testDb();
const BASE = 'sites.localhost';

let owner: Awaited<ReturnType<typeof createOwner>>;
let approver: OrgContext;
let siteId: string;
let host: string;

beforeAll(async () => {
  owner = await createOwner(db, { orgName: '事業情報の同期（試験）' });
  approver = { ...owner.ctx, role: 'approver' };
});
afterAll(close);
beforeEach(async () => {
  await db.execute(
    sql`update jobs set status = 'cancelled' where type = 'site.publish' and status in ('queued', 'running') and org_id = ${owner.ctx.orgId}::uuid`,
  );
  resetServeCacheForTests();
  const s = await createSite(owner.ctx, { name: '同期の確認' });
  siteId = s.site.id;
  host = `${s.site.subdomain}.${BASE}`;
  await seedDoc();
});

async function runJobs() {
  await db.execute(
    sql`update jobs set run_at = now() where type = 'site.publish' and status = 'queued' and org_id = ${owner.ctx.orgId}::uuid`,
  );
  const w = new JobWorker({
    db,
    handlers: [createPublishHandler()],
    leaseMs: 2000,
    orgIds: [owner.ctx.orgId],
  });
  while (await w.runOnce()) {
    // 積まれた公開を順に実行する
  }
}

async function get(path = '/') {
  resetServeCacheForTests();
  const res = await serveSite(new Request(`http://${host}${path}`), host, path, {
    db,
    storage: getStorage(),
    cacheMs: 0,
    sitesBaseDomain: BASE,
    httpsOnly: false,
    now: Date.now,
  });
  return { res, text: await res.text() };
}

async function seedDoc() {
  const doc = editFixtureDoc();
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

async function publishDraft() {
  const draft = await getDraft(owner.ctx, siteId);
  await requestPublish(owner.ctx, siteId, {
    requestId: `req_${randomUUID()}`,
    revisionId: draft.revision.id,
  });
  await runJobs();
}

/** 消費電力の事実を確認済みで登録し、公開しておく（本文と一致した状態） */
async function startPublished() {
  const fact = await createFact(owner.ctx, siteId, {
    key: 'product.r1.power',
    category: 'offering',
    label: '消費電力',
    value: '24W',
  });
  const first = await reviewFactAndSync(approver, siteId, fact.id, { status: 'verified' });
  expect(first.sync).toBeNull(); // 本文と一致しているので変更案はない
  await publishDraft();
  expect((await get('/ring-light')).text).toContain('24W');
  return fact;
}

const spec = async () => {
  const d = await getDraft(owner.ctx, siteId);
  const s = d.document.pages
    .find((p) => p.id === 'pg_prod000001')!
    .sections.find((x) => x.type === 'specs')!;
  return s.type === 'specs' ? s.props.rows[0]!.value : null;
};

describe('事業情報の変更の同期', () => {
  it('差分承認：確認済みの変更から変更案を作り、承認で本文・構造化データを同じ版で公開し、取り消せる', async () => {
    const fact = await startPublished();
    await updateFact(owner.ctx, siteId, fact.id, { value: '18W' });
    const { sync } = await reviewFactAndSync(approver, siteId, fact.id, { status: 'verified' });
    expect(sync).toMatchObject({
      status: 'pending',
      auto: false,
      changes: [{ pageId: 'pg_prod000001', label: '消費電力', from: '24W', to: '18W' }],
    });
    // 承認前は公開ページも下書きも変わらない
    expect(await spec()).toBe('24W');
    expect((await get('/ring-light')).text).toContain('24W');

    // 承認者は公開の権限がない
    expect(
      await approveFactSync(approver, siteId, sync!.id, { publish: true }).catch((e) => e.status),
    ).toBe(403);
    const approved = await approveFactSync(owner.ctx, siteId, sync!.id, { publish: true });
    expect(approved).toMatchObject({ status: 'published', publicationNumber: 2 });
    expect(await spec()).toBe('18W');
    await runJobs();
    const page = await get('/ring-light');
    expect(page.text).toContain('18W');
    expect(page.text).not.toContain('24W');
    const ld = JSON.parse(
      /<script type="application\/ld\+json">(.*?)<\/script>/.exec(page.text)![1]!,
    );
    expect(JSON.stringify(ld)).toContain('"value":"18W"');
    // 変わったページだけ更新日時が進む（トップは本文が同じなので前の公開の日時のまま）
    const manifests = await withSystem(db, (tx) =>
      tx.execute<{
        number: number;
        manifest: { pages: Record<string, { lastmod: string }>; builtAt: string };
      }>(
        sql`select number, manifest from site_publications where site_id = ${siteId} and status = 'succeeded' order by number`,
      ),
    );
    const [m1, m2] = manifests.rows.map((r) => r.manifest);
    expect(m2!.pages['']!.lastmod).toBe(m1!.builtAt);
    expect(m2!.pages['ring-light']!.lastmod).toBe(m2!.builtAt);
    // 2回目の承認は受け付けない
    expect(
      await approveFactSync(owner.ctx, siteId, sync!.id, { publish: true }).catch((e) => e.code),
    ).toBe('sync_not_pending');

    const reverted = await revertFactSync(owner.ctx, siteId, sync!.id);
    expect(reverted).toMatchObject({ status: 'reverted', restoredPublication: true });
    expect(await spec()).toBe('24W');
    expect((await get('/ring-light')).text).toContain('24W');
    const { publications } = await listPublications(owner.ctx, siteId);
    expect(publications[0]).toMatchObject({ kind: 'restore', sourceNumber: 1, live: true });
  });

  it('許可項目の自動反映：承認なしで公開し、下書きに未公開の変更があれば下書きへの反映だけにする', async () => {
    const fact = await startPublished();
    expect(
      await updateFactSyncSettings(approver, siteId, { autoKeys: ['product.r1.power'] }).catch(
        (e) => e.status,
      ),
    ).toBe(403);
    await updateFactSyncSettings(owner.ctx, siteId, { autoKeys: ['product.r1.power'] });

    await updateFact(owner.ctx, siteId, fact.id, { value: '20W' });
    const { sync } = await reviewFactAndSync(approver, siteId, fact.id, { status: 'verified' });
    expect(sync).toMatchObject({ status: 'published', auto: true, error: null });
    await runJobs();
    expect((await get('/ring-light')).text).toContain('20W');

    // 下書きに別の未公開の変更がある
    const draft = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: draft.revision.id,
      ops: [{ op: 'update_meta', changes: { name: 'まだ公開しない名前' } }],
    });
    await updateFact(owner.ctx, siteId, fact.id, { value: '22W' });
    const second = await reviewFactAndSync(approver, siteId, fact.id, { status: 'verified' });
    expect(second.sync).toMatchObject({
      status: 'applied',
      auto: true,
      error: { code: 'draft_has_unpublished_changes' },
    });
    expect(await spec()).toBe('22W');
    expect((await get('/ring-light')).text).toContain('20W');
    expect((await get('/ring-light')).text).not.toContain('まだ公開しない名前');
  });

  it('自動公開を設定した利用者が権限を失っていれば、自動では反映せず承認待ちにする', async () => {
    const fact = await startPublished();
    await updateFactSyncSettings(owner.ctx, siteId, { autoKeys: ['product.r1.power'] });
    await withSystem(db, (tx) =>
      tx
        .update(sites)
        .set({ factSyncSettings: { autoKeys: ['product.r1.power'], updatedBy: randomUUID() } })
        .where(eq(sites.id, siteId)),
    );
    await updateFact(owner.ctx, siteId, fact.id, { value: '30W' });
    const { sync } = await reviewFactAndSync(approver, siteId, fact.id, { status: 'verified' });
    expect(sync).toMatchObject({
      status: 'pending',
      auto: false,
      error: { code: 'auto_forbidden' },
    });
    expect(await spec()).toBe('24W');
  });

  it('案の後で下書きが変わっていれば作り直し、文章の参照は確認対象として挙げ、見送れる', async () => {
    const fact = await startPublished();
    // 見出しのセクションも消費電力を参照している（自由な文章なので書き換えない）
    const draft = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: draft.revision.id,
      ops: [
        {
          op: 'update_section',
          pageId: 'pg_prod000001',
          sectionId: 'sec_phero00001',
          changes: { factKeys: ['product.r1.power'] },
        },
      ],
    });
    await updateFact(owner.ctx, siteId, fact.id, { value: '18W' });
    const { sync } = await reviewFactAndSync(approver, siteId, fact.id, { status: 'verified' });
    expect(sync).toMatchObject({
      auto: false,
      reviews: [{ sectionId: 'sec_phero00001', factLabel: '消費電力' }],
    });

    // 案の後に、同じ行を手で書き換える
    const d2 = await getDraft(owner.ctx, siteId);
    const prod = d2.document.pages.find((p) => p.id === 'pg_prod000001')!;
    const specs = prod.sections.find((s) => s.type === 'specs')!;
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: d2.revision.id,
      ops: [
        {
          op: 'update_section',
          pageId: prod.id,
          sectionId: specs.id,
          changes: {
            props: {
              rows: specs.type === 'specs' ? [{ ...specs.props.rows[0]!, value: '19W' }] : [],
            },
          },
        },
      ],
    });
    const err = await approveFactSync(approver, siteId, sync!.id, {}).catch((e) => e);
    expect(err).toMatchObject({ status: 409, code: 'sync_outdated' });
    const { syncs } = await listFactSyncs(owner.ctx, siteId);
    const next = syncs.find((s) => s.status === 'pending')!;
    expect(next.changes).toMatchObject([{ from: '19W', to: '18W' }]);
    expect(next.id).toBe(err.details.syncId);
    const dismissed = await dismissFactSync(approver, siteId, next.id);
    expect(dismissed.status).toBe('dismissed');
    expect(await spec()).toBe('19W');
  });
});

describe('変更案の計算', () => {
  it('確認済みの事実と違う仕様の行だけを合わせ、表に入らない長さは確認対象にする', () => {
    const doc = editFixtureDoc();
    const plan = planSync(
      doc,
      [
        {
          key: 'product.r1.power',
          label: '消費電力',
          value: 'x'.repeat(501),
          status: 'verified',
          category: 'offering',
        },
      ],
      ['product.r1.power'],
    );
    expect(plan.ops).toEqual([]);
    expect(plan.reviews).toMatchObject([{ factKey: 'product.r1.power' }]);
    const unverified = planSync(
      doc,
      [
        {
          key: 'product.r1.power',
          label: '消費電力',
          value: '1W',
          status: 'unverified',
          category: 'offering',
        },
      ],
      ['product.r1.power'],
    );
    expect(unverified).toEqual({ ops: [], changes: [], reviews: [] });
  });
});
