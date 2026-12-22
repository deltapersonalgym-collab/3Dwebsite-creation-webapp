import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeCrm } from '../../../test/fake-crm';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc } from '../ai/fixtures';
import { openSecret, sealSecret, signToken, verifyToken } from '../crypto/secrets';
import {
  emailOutbox,
  formDeliveries,
  type Job,
  formSubmissions,
  siteFormSettings,
  siteRevisions,
  sites,
} from '../db/schema';
import { withOrg } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { emailSendHandler, setMailDriverForTests } from '../mail';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import type { OrgContext } from '../services/context';
import {
  deleteSubmission,
  getFormSettings,
  listSubmissions,
  retryDelivery,
  rotateWebhookSecret,
  setWebhookPaused,
  updateFormSettings,
} from '../services/forms';
import { deleteAsset, uploadAsset } from '../services/assets';
import { checkDraftForPublish, requestPublish } from '../services/publications';
import { createPublishHandler } from '../services/publish-build';
import { getInsights } from '../services/insights';
import { createSite, getDraft } from '../services/sites';
import { createFormDeliverHandler, DOCUMENT_TOKEN, webhookSignature } from './deliver';
import { formPage } from './submit';
import { isPrivateAddress, webhookUrlProblem } from './webhook';

const { db, close } = testDb();
const BASE = 'sites.localhost';
const FORM = 'sec_form000001';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

let owner: Awaited<ReturnType<typeof createOwner>>;
let crm: FakeCrm;
let siteId: string;
let host: string;
let ipSeq = 0;

beforeAll(async () => {
  owner = await createOwner(db, { orgName: 'フォームの受信（試験）' });
  crm = new FakeCrm();
  await crm.start();
});
afterAll(async () => {
  await crm.close();
  await close();
});
beforeEach(async () => {
  crm.reset();
  resetServeCacheForTests();
  const s = await createSite(owner.ctx, { name: 'フォームの確認' });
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

async function get(path: string, h = host) {
  resetServeCacheForTests();
  const res = await serveSite(new Request(`http://${h}${path}`), h, path, deps());
  return res;
}

/** 公開ページのフォームから送る（訪問者ごとに IP を変えて、回数制限を試験ごとに分ける） */
async function submit(
  values: Record<string, string>,
  opts: { json?: boolean; ip?: string; path?: string } = {},
) {
  const path = opts.path ?? `/_m/f/${FORM}`;
  const req = new Request(`http://${host}${path}`, {
    method: 'POST',
    headers: {
      'content-type': opts.json ? 'application/json' : 'application/x-www-form-urlencoded',
      ...(opts.json ? { accept: 'application/json' } : {}),
      'x-forwarded-for': opts.ip ?? `203.0.113.${(ipSeq++ % 250) + 1}`,
    },
    body: opts.json ? JSON.stringify(values) : new URLSearchParams(values).toString(),
  });
  return serveSite(req, host, path, deps());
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

async function runJobs(types: string[], send?: Parameters<typeof createFormDeliverHandler>[0]) {
  await db.execute(
    sql`update jobs set run_at = now() where status = 'queued' and org_id = ${owner.ctx.orgId}::uuid and type = any(${`{${types.join(',')}}`}::text[])`,
  );
  const w = new JobWorker({
    db,
    handlers: [createPublishHandler(), createFormDeliverHandler(send)].filter((h) =>
      types.includes(h.type),
    ),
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

async function submissions() {
  return withOrg(db, owner.ctx.orgId, (tx) =>
    tx.select().from(formSubmissions).where(eq(formSubmissions.siteId, siteId)),
  );
}

async function deliveries() {
  return withOrg(db, owner.ctx.orgId, (tx) =>
    tx.select().from(formDeliveries).where(eq(formDeliveries.siteId, siteId)),
  );
}

async function storedSettings() {
  const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
    tx.select().from(siteFormSettings).where(eq(siteFormSettings.siteId, siteId)),
  );
  return row;
}

async function uploadPdf(name = '製品カタログ.pdf') {
  const up = await uploadAsset(owner.ctx, { bytes: PDF, filename: name }, { rights: 'owned' });
  return up.asset.id;
}

async function configure(opts: { emails?: string[]; webhook?: boolean; document?: string } = {}) {
  return updateFormSettings(owner.ctx, siteId, {
    notifyEmails: opts.emails ?? [],
    webhookUrl: opts.webhook ? `${crm.url}/hooks/mirai` : null,
    documents: opts.document ? { [FORM]: opts.document } : {},
  });
}

const visitor = (n = 1) => ({ name: `山田 ${n}`, email: `visitor${n}@example.com` });

describe('公開ページのフォームの受付', () => {
  it('公開版のフォームは受付先に送り、人に見えない確認欄を持つ（JavaScript なしで送れる）', async () => {
    const res = await get('/contact');
    const html = await res.text();
    expect(html).toContain(`action="/_m/f/${FORM}"`);
    expect(html).toContain('method="post"');
    expect(html).toMatch(
      /<div class="site-hp" aria-hidden="true">.*<input[^>]*tabindex="-1"[^>]*name="_hp"/i,
    );
    expect(html).toContain('type="submit"');
    expect(html).not.toContain('現在、このフォームからは送信できません');
  });

  it('送信を記録して送信後の案内へ移る。同じ内容の再送は1件にまとめる', async () => {
    const res = await submit(visitor());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`http://${host}/_m/f/${FORM}/done`);
    const done = await get(`/_m/f/${FORM}/done`);
    expect(done.status).toBe(200);
    const text = await done.text();
    expect(text).toContain('資料をお送りします。');
    expect(text).toContain('href="/contact#sec_form000001"');
    expect(done.headers.get('x-robots-tag')).toBe('noindex');

    // 二重クリック・戻る→再送
    expect((await submit(visitor())).status).toBe(303);
    expect((await submit({ ...visitor(), name: ' 山田  1 ' })).status).toBe(303);
    const rows = await submissions();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.duplicateCount).toBe(2);
    expect(rows[0]!.fields).toEqual([
      { name: 'name', label: 'お名前', value: '山田 1' },
      { name: 'email', label: 'メール', value: 'visitor1@example.com' },
    ]);
    expect(rows[0]!.requesterEmail).toBe('visitor1@example.com');

    // 内容が違えば別の受信
    expect((await submit(visitor(2))).status).toBe(303);
    expect(await submissions()).toHaveLength(2);
  });

  it('同時に届いた同じ内容の送信も1件にまとめる', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => submit(visitor(7))));
    expect(results.map((r) => r.status)).toEqual([303, 303, 303, 303, 303]);
    const rows = await submissions();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.duplicateCount).toBe(4);
  });

  it('入力の誤りは項目ごとに示し、登録しない。JSON でも送れる', async () => {
    const bad = await submit({ name: '', email: 'not-an-email' });
    expect(bad.status).toBe(400);
    const html = await bad.text();
    expect(html).toContain('「お名前」を入力してください');
    expect(html).toContain('「メール」のメールアドレスの形式が正しくありません');
    expect(html).toContain('href="/contact#sec_form000001"');

    const badJson = await submit({ name: 'x' }, { json: true });
    expect(badJson.status).toBe(400);
    expect(((await badJson.json()) as { errors: string[] }).errors).toContain(
      '「メール」を入力してください',
    );
    expect(await submissions()).toHaveLength(0);

    const ok = await submit({ ...visitor(3), unknown: 'ignored' }, { json: true });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, message: '資料をお送りします。' });
    const [row] = await submissions();
    expect(row!.fields.map((f) => f.name)).toEqual(['name', 'email']);
  });

  it('DB に保存できない文字（NUL）は除いて受け付け、大きすぎる送信は読み切らずに断る', async () => {
    const res = await submit({ ...visitor(5), name: '山田\u0000 5' });
    expect(res.status).toBe(303);
    expect((await submissions())[0]!.fields[0]).toMatchObject({ name: 'name', value: '山田 5' });

    let sent = 0;
    const path = `/_m/f/${FORM}`;
    const endless = new Request(`http://${host}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      // content-length がない（分割して送る）
      body: new ReadableStream({
        pull(c) {
          sent += 1;
          if (sent > 200) c.close();
          else c.enqueue(new Uint8Array(16 * 1024).fill(97));
        },
      }),
      duplex: 'half',
    } as RequestInit);
    expect((await serveSite(endless, host, path, deps())).status).toBe(400);
    expect(sent).toBeLessThan(20);
    expect(await submissions()).toHaveLength(1);
  });

  it('人に見えない確認欄が埋まった送信（自動送信）は登録せず、同じ応答を返す', async () => {
    const res = await submit({ ...visitor(4), _hp: 'http://spam.example' });
    expect(res.status).toBe(303);
    expect(await submissions()).toHaveLength(0);
  });

  it('同じ訪問者からの大量の送信は止める', async () => {
    const ip = '198.51.100.77';
    for (let i = 0; i < 10; i++) expect((await submit(visitor(100 + i), { ip })).status).toBe(303);
    const res = await submit(visitor(200), { ip });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    // 別の訪問者は送れる
    expect((await submit(visitor(201))).status).toBe(303);
  });

  it('公開版にないフォーム・送信以外の方法は受け付けない', async () => {
    expect((await submit(visitor(), { path: '/_m/f/sec_nope' })).status).toBe(404);
    const getForm = await get(`/_m/f/${FORM}`);
    expect(getForm.status).toBe(405);
    const put = await serveSite(
      new Request(`http://${host}/contact`, { method: 'POST', body: 'x' }),
      host,
      '/contact',
      deps(),
    );
    expect(put.status).toBe(405);
  });
});

describe('受信の配送（通知メール・CRM・資料）', () => {
  it('通知メール・CRM（署名・再送識別付き）・資料のリンクを送り、受信一覧で追える', async () => {
    const docId = await uploadPdf();
    const { webhookSecret, settings } = await configure({
      emails: ['Sales@Example.co.jp', 'sales@example.co.jp', 'support@example.co.jp'],
      webhook: true,
      document: docId,
    });
    expect(webhookSecret).toMatch(/^whsec_/);
    expect(settings.notifyEmails).toEqual(['sales@example.co.jp', 'support@example.co.jp']);
    expect(settings.webhook).toMatchObject({ paused: false, hasSecret: true });
    expect(JSON.stringify(settings)).not.toContain(webhookSecret!);
    expect(settings.documents[0]).toMatchObject({ sectionId: FORM, filename: '製品カタログ.pdf' });

    expect((await submit(visitor(10))).status).toBe(303);
    await runJobs(['form.deliver']);

    // CRM
    expect(crm.requests).toHaveLength(1);
    const req = crm.requests[0]!;
    expect(req.path).toBe('/hooks/mirai');
    const [sub] = await submissions();
    expect(req.headers['idempotency-key']).toBe(sub!.id);
    expect(req.headers['x-mirai-event']).toBe('form.submitted');
    const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers['x-mirai-signature'] ?? '');
    expect(m).not.toBeNull();
    expect(m![2]).toBe(webhookSignature(webhookSecret!, Number(m![1]), req.body));
    const payload = JSON.parse(req.body);
    expect(payload).toMatchObject({
      event: 'form.submitted',
      id: sub!.id,
      form: { id: FORM, purpose: 'document_request', page: '/contact' },
      fields: { name: '山田 10', email: 'visitor10@example.com' },
    });

    // 通知メールと資料のメール
    const mails = await db
      .select()
      .from(emailOutbox)
      .where(
        sql`${emailOutbox.toAddress} in ('sales@example.co.jp', 'support@example.co.jp', 'visitor10@example.com') and ${emailOutbox.createdAt} > now() - interval '1 minute'`,
      );
    const notify = mails.filter((x) => x.kind === 'form_notify');
    expect(notify.map((x) => x.toAddress).sort()).toEqual([
      'sales@example.co.jp',
      'support@example.co.jp',
    ]);
    expect(notify[0]!.bodyText).toContain('お名前：山田 10');
    const docMail = mails.find((x) => x.kind === 'form_document');
    expect(docMail?.toAddress).toBe('visitor10@example.com');
    const link = /http:\/\/[^\s]+\/_m\/d\/([A-Za-z0-9_.-]+)/.exec(docMail!.bodyText);
    expect(link).not.toBeNull();

    // 資料のダウンロード
    const dl = await get(`/_m/d/${link![1]}`);
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-type')).toBe('application/pdf');
    expect(dl.headers.get('content-disposition')).toContain('attachment');
    expect(Buffer.from(await dl.arrayBuffer()).equals(PDF)).toBe(true);

    // 一覧：配送ごとの状態
    const list = await listSubmissions(owner.ctx, siteId);
    expect(list.submissions).toHaveLength(1);
    const ds = list.submissions[0]!.deliveries;
    expect(ds.map((d) => [d.channel, d.status]).sort()).toEqual([
      ['document_email', 'sent'],
      ['notify_email', 'sent'],
      ['notify_email', 'sent'],
      ['webhook', 'sent'],
    ]);
    expect(ds.find((d) => d.channel === 'webhook')!.target).toBe(new URL(crm.url).host);
  });

  it('資料のリンクは期限切れ・改ざん・別サイト・素材の削除で使えない', async () => {
    const docId = await uploadPdf();
    await configure({ document: docId });
    await submit(visitor(11));
    const [sub] = await submissions();
    const valid = signToken(DOCUMENT_TOKEN, {
      s: sub!.id,
      a: docId,
      v: 1,
      e: Math.floor(Date.now() / 1000) + 60,
    });
    expect((await get(`/_m/d/${valid}`)).status).toBe(200);

    const expired = signToken(DOCUMENT_TOKEN, {
      s: sub!.id,
      a: docId,
      v: 1,
      e: Math.floor(Date.now() / 1000) - 1,
    });
    expect((await get(`/_m/d/${expired}`)).status).toBe(410);
    expect((await get(`/_m/d/${valid.slice(0, -2)}xx`)).status).toBe(404);
    expect((await get('/_m/d/%zz')).status).toBe(404);
    const otherPurpose = signToken('share', { s: sub!.id, a: docId, v: 1, e: 9e9 });
    expect((await get(`/_m/d/${otherPurpose}`)).status).toBe(404);

    // 別のサイト（同じ組織）のホスト名では出さない
    const other = await createSite(owner.ctx, { name: '別のサイト' });
    const prevSite = siteId;
    siteId = other.site.id;
    await seedDoc();
    await publishDraft();
    const otherHost = `${other.site.subdomain}.${BASE}`;
    expect((await get(`/_m/d/${valid}`, otherHost)).status).toBe(404);
    siteId = prevSite;

    await deleteAsset(owner.ctx, docId);
    expect((await get(`/_m/d/${valid}`)).status).toBe(404);
  });

  it('CRM を一時停止すると保留し、再開すると送る', async () => {
    await configure({ webhook: true });
    await setWebhookPaused(owner.ctx, siteId, true);
    await submit(visitor(20));
    await submit(visitor(21));
    await runJobs(['form.deliver']);
    expect(crm.requests).toHaveLength(0);
    let ds = await deliveries();
    expect(ds.map((d) => d.status)).toEqual(['paused', 'paused']);
    expect((await getFormSettings(owner.ctx, siteId)).pausedDeliveries).toBe(2);

    // 一時停止中の手動の再送はできない
    await expect(retryDelivery(owner.ctx, siteId, ds[0]!.id)).rejects.toMatchObject({
      status: 409,
    });

    const r = await setWebhookPaused(owner.ctx, siteId, false);
    expect(r.resumed).toBe(2);
    await runJobs(['form.deliver']);
    expect(crm.requests).toHaveLength(2);
    ds = await deliveries();
    expect(ds.map((d) => d.status)).toEqual(['sent', 'sent']);
    expect((await getFormSettings(owner.ctx, siteId)).pausedDeliveries).toBe(0);
  });

  it('CRM の一時的な失敗は間隔をあけて送り直し、上限で失敗にする。失敗は手動で送り直せる', async () => {
    await configure({ webhook: true });
    crm.respondWith(503, 2);
    await submit(visitor(30));
    await runJobs(['form.deliver']);
    let [d] = await deliveries();
    expect(d!.status).toBe('retrying');
    expect(d!.lastError).toMatchObject({ code: 'webhook_http', httpStatus: 503 });
    await runJobs(['form.deliver']);
    await runJobs(['form.deliver']);
    [d] = await deliveries();
    expect(d!.status).toBe('sent');
    expect(crm.requests).toHaveLength(3);
    // 受け手が重複を見分けられるように、送り直しでも同じ識別子
    expect(new Set(crm.requests.map((r) => r.headers['idempotency-key'])).size).toBe(1);

    // 上限まで失敗
    crm.reset();
    crm.respondWith(500, 20);
    await submit(visitor(31));
    for (let i = 0; i < 8; i++) await runJobs(['form.deliver']);
    const failed = (await deliveries()).find((x) => x.status !== 'sent')!;
    expect(failed.status).toBe('failed');
    expect(failed.attempts).toBe(8);
    expect(crm.requests).toHaveLength(8);

    // 4xx（受け手の設定の誤り）は送り直さない
    crm.reset();
    crm.respondWith(400, 1);
    await submit(visitor(32));
    await runJobs(['form.deliver']);
    const rejected = (await deliveries()).filter((x) => x.status === 'failed');
    expect(rejected).toHaveLength(2);

    // 手動で送り直す
    crm.reset();
    const list = await listSubmissions(owner.ctx, siteId);
    const retryable = list.submissions.flatMap((s) => s.deliveries).filter((x) => x.canRetry);
    expect(retryable).toHaveLength(2);
    for (const x of retryable) await retryDelivery(owner.ctx, siteId, x.id);
    await runJobs(['form.deliver']);
    expect((await deliveries()).every((x) => x.status === 'sent')).toBe(true);
    expect(crm.requests).toHaveLength(2);
    await expect(retryDelivery(owner.ctx, siteId, failed.id)).rejects.toMatchObject({
      status: 409,
    });
  });

  it('CRM に届かない（接続できない）ときも送り直し、運営者が理由を見られる', async () => {
    await updateFormSettings(owner.ctx, siteId, {
      notifyEmails: [],
      webhookUrl: 'http://127.0.0.1:9/closed',
      documents: {},
    });
    await submit(visitor(40));
    await runJobs(['form.deliver']);
    const [d] = await deliveries();
    expect(d!.status).toBe('retrying');
    expect(d!.lastError?.code).toBe('webhook_network');
    const list = await listSubmissions(owner.ctx, siteId);
    expect(list.submissions[0]!.deliveries[0]!.lastError?.message).toBeTruthy();
  });

  it('通知・資料のメールが送れないときは上限で失敗にし、受信一覧と成果画面で失敗として数え、送り直せる', async () => {
    const docId = await uploadPdf();
    await configure({ emails: ['sales@example.co.jp'], document: docId });
    await submit(visitor(41));
    await runJobs(['form.deliver']);
    // 配送は「メールの送信の依頼」まで済んでいる
    const outboxIds = (await deliveries()).map((d) => d.outboxId!);
    expect(outboxIds).toHaveLength(2);
    const sendJob = (outboxId: string, attempts: number) =>
      emailSendHandler.run({
        db,
        job: {
          id: randomUUID(),
          type: 'email.send',
          payload: { outboxId },
          attempts,
          maxAttempts: 5,
        } as unknown as Job,
        signal: new AbortController().signal,
      });
    const outbox = (id: string) =>
      db
        .select()
        .from(emailOutbox)
        .where(eq(emailOutbox.id, id))
        .then((r) => r[0]!);

    setMailDriverForTests({
      simulated: false,
      async send() {
        throw new Error('connect ECONNREFUSED 192.0.2.25:587');
      },
    });
    try {
      for (const id of outboxIds) {
        await expect(sendJob(id, 1)).rejects.toThrow('ECONNREFUSED');
        // 途中の失敗は理由を残して送信待ちのまま（ジョブが送り直す）
        expect(await outbox(id)).toMatchObject({
          status: 'pending',
          error: expect.stringContaining('ECONNREFUSED'),
        });
        await expect(sendJob(id, 5)).rejects.toThrow('ECONNREFUSED');
        expect((await outbox(id)).status).toBe('failed');
      }
    } finally {
      setMailDriverForTests(null);
    }

    const list = await listSubmissions(owner.ctx, siteId);
    const shown = list.submissions[0]!.deliveries;
    expect(shown.map((d) => [d.channel, d.mail?.status, d.canRetry]).sort()).toEqual([
      ['document_email', 'failed', true],
      ['notify_email', 'failed', true],
    ]);
    // 成果画面の「到達」は実際の送信の結果で数える
    let insights = await getInsights(owner.ctx, siteId, 7);
    expect(insights.forms.deliveries).toMatchObject({ total: 2, sent: 0, failed: 2, waiting: 0 });

    // 送り直すと新しいメールとして送信待ちになり、送れれば到達に数える
    for (const d of shown) await retryDelivery(owner.ctx, siteId, d.id);
    await runJobs(['form.deliver']);
    insights = await getInsights(owner.ctx, siteId, 7);
    expect(insights.forms.deliveries).toMatchObject({ total: 2, sent: 0, failed: 0, waiting: 2 });
    for (const d of await deliveries()) await sendJob(d.outboxId!, 1);
    insights = await getInsights(owner.ctx, siteId, 7);
    expect(insights.forms.deliveries).toMatchObject({ total: 2, sent: 2, failed: 0, waiting: 0 });
  });

  it('資料が未設定・送付先がないときは資料を送らない', async () => {
    await configure({ emails: ['sales@example.co.jp'] });
    await submit(visitor(50));
    const ds = await deliveries();
    expect(ds.map((d) => d.channel)).toEqual(['notify_email']);
  });
});

describe('受信一覧の続き', () => {
  it('同じミリ秒に届いた受信も、続きの表示で抜けない', async () => {
    const values = [456, 457, 458].map((micros) => ({
      orgId: owner.ctx.orgId,
      siteId,
      sectionId: FORM,
      pageSlug: '',
      formHeading: '-',
      purpose: 'inquiry' as const,
      fields: [],
      dedupeKey: String(micros),
      createdAt: sql`${`2026-01-01T00:00:00.123${micros}Z`}::timestamptz`,
    }));
    const saved = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.insert(formSubmissions).values(values).returning({ id: formSubmissions.id }),
    );
    const seen: string[] = [];
    let before: string | null = null;
    do {
      const page = await listSubmissions(owner.ctx, siteId, { limit: 1, before });
      seen.push(...page.submissions.map((s) => s.id));
      before = page.nextBefore;
    } while (before && seen.length < 10);
    expect(seen).toEqual(saved.map((s) => s.id).reverse());
    await expect(listSubmissions(owner.ctx, siteId, { before: 'きのう' })).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe('受信設定と公開前検査', () => {
  it('通知先・資料がないことを公開前検査で知らせ、設定すると消える', async () => {
    let checks = (await checkDraftForPublish(owner.ctx, siteId)).checks.map((c) => c.code);
    expect(checks).toContain('form_no_notification');
    expect(checks).toContain('form_document_missing');
    expect(checks).not.toContain('form_not_connected');

    const docId = await uploadPdf();
    await configure({ emails: ['sales@example.co.jp'], document: docId });
    checks = (await checkDraftForPublish(owner.ctx, siteId)).checks.map((c) => c.code);
    expect(checks).not.toContain('form_no_notification');
    expect(checks).not.toContain('form_document_missing');
  });

  it('不正な設定は保存しない（URL・宛先・資料の種類・ほかのフォーム）', async () => {
    await expect(
      updateFormSettings(owner.ctx, siteId, {
        notifyEmails: ['x'],
        webhookUrl: null,
        documents: {},
      }),
    ).rejects.toThrow();
    await expect(
      updateFormSettings(owner.ctx, siteId, {
        notifyEmails: [],
        webhookUrl: 'ftp://crm.example.com/x',
        documents: {},
      }),
    ).rejects.toMatchObject({ code: 'webhook_url_invalid' });
    const png = await uploadAsset(
      owner.ctx,
      {
        bytes: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64',
        ),
        filename: 'x.png',
      },
      {},
    );
    await expect(
      updateFormSettings(owner.ctx, siteId, {
        notifyEmails: [],
        webhookUrl: null,
        documents: { [FORM]: png.asset.id },
      }),
    ).rejects.toMatchObject({ code: 'asset_not_document' });
    const docId = await uploadPdf();
    await expect(
      updateFormSettings(owner.ctx, siteId, {
        notifyEmails: [],
        webhookUrl: null,
        documents: { sec_other: docId },
      }),
    ).rejects.toMatchObject({ code: 'form_not_found' });
  });

  it('署名用の鍵は保存時に一度だけ返し、暗号化して保存する。作り直すと新しい鍵で署名する', async () => {
    const first = await configure({ webhook: true });
    const again = await configure({ webhook: true });
    expect(again.webhookSecret).toBeNull();
    const rotated = await rotateWebhookSecret(owner.ctx, siteId);
    expect(rotated.webhookSecret).not.toBe(first.webhookSecret);
    const row = await storedSettings();
    expect(row!.webhookSecretEnc!).not.toContain(rotated.webhookSecret);
    expect(openSecret(row!.webhookSecretEnc!)).toBe(rotated.webhookSecret);

    await submit(visitor(60));
    await runJobs(['form.deliver']);
    const req = crm.requests[0]!;
    const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers['x-mirai-signature']!);
    expect(m![2]).toBe(webhookSignature(rotated.webhookSecret, Number(m![1]), req.body));

    // 連携を外すと鍵も消える
    const off = await configure({ webhook: false });
    expect(off.settings.webhook).toBeNull();
    const after = await storedSettings();
    expect(after!.webhookSecretEnc).toBeNull();
  });

  it('受信の閲覧は forms.view、設定・再送・削除は forms.manage が必要', async () => {
    await submit(visitor(70));
    const editor: OrgContext = { ...owner.ctx, role: 'editor' };
    const approver: OrgContext = { ...owner.ctx, role: 'approver' };
    expect((await listSubmissions(editor, siteId)).submissions).toHaveLength(1);
    await expect(listSubmissions(approver, siteId)).rejects.toMatchObject({ status: 403 });
    await expect(getFormSettings(approver, siteId)).rejects.toMatchObject({ status: 403 });
    await expect(
      updateFormSettings(editor, siteId, { notifyEmails: [], webhookUrl: null, documents: {} }),
    ).rejects.toMatchObject({ status: 403 });
    const [sub] = await submissions();
    await expect(deleteSubmission(editor, siteId, sub!.id)).rejects.toMatchObject({ status: 403 });

    // 別の組織からは見えない
    const other = await createOwner(db, { orgName: '別の組織' });
    await expect(listSubmissions(other.ctx, siteId)).resolves.toMatchObject({ submissions: [] });
    await expect(deleteSubmission(other.ctx, siteId, sub!.id)).rejects.toMatchObject({
      status: 404,
    });

    await deleteSubmission(owner.ctx, siteId, sub!.id);
    expect(await submissions()).toHaveLength(0);
  });
});

describe('Webhook の宛先の検査と秘密の暗号化', () => {
  it('本番相当では https の外部の宛先だけを許す', () => {
    expect(webhookUrlProblem('https://crm.example.com/hook', false)).toBeNull();
    expect(webhookUrlProblem('http://crm.example.com/hook', false)).toMatch(/https/);
    expect(webhookUrlProblem('https://localhost/hook', false)).toMatch(/内部/);
    expect(webhookUrlProblem('https://10.1.2.3/hook', false)).toMatch(/内部/);
    expect(webhookUrlProblem('https://169.254.169.254/latest', false)).toMatch(/内部/);
    expect(webhookUrlProblem('https://[::1]/hook', false)).toMatch(/内部/);
    expect(webhookUrlProblem('https://user:pw@crm.example.com/', false)).toMatch(/パスワード/);
    expect(webhookUrlProblem('not a url', false)).toMatch(/形式/);
    // 開発・試験は模擬の CRM（ローカル）を使える
    expect(webhookUrlProblem('http://127.0.0.1:4010/hook', true)).toBeNull();
  });

  it('内部ネットワークのアドレスを見分ける', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
    ])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '203.0.113.5', '172.32.0.1', '2001:4860:4860::8888'])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it('暗号化した秘密は改ざんを検出し、トークンは用途ごとに別の鍵で署名する', () => {
    const sealed = sealSecret('whsec_abc');
    expect(sealed).not.toContain('whsec_abc');
    expect(openSecret(sealed)).toBe('whsec_abc');
    expect(sealSecret('whsec_abc')).not.toBe(sealed);
    const parts = sealed.split('.');
    parts[2] = Buffer.from('tampered').toString('base64url');
    expect(() => openSecret(parts.join('.'))).toThrow();

    const t = signToken('a', { x: 1 });
    expect(verifyToken<{ x: number }>('a', t)).toEqual({ x: 1 });
    expect(verifyToken('b', t)).toBeNull();
    const [body, mac] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ x: 2 })).toString('base64url');
    expect(verifyToken('a', `${forged}.${mac}`)).toBeNull();
    expect(verifyToken('a', `${body}`)).toBeNull();
  });
});

describe('送信の案内のページ', () => {
  it('サイトの担当者が決めた文は、すべて文字として出す（HTML として扱うのは箇条書きの枠だけ）', async () => {
    const text = '<ul><img src=x onerror=alert(1)></ul>';
    const html = await formPage(200, text, [text, [text]], null).text();
    expect(html).not.toContain('<img');
    expect(html.match(/<ul>/g)).toHaveLength(1);
    expect(html).toContain(
      '<ul><li>&lt;ul&gt;&lt;img src=x onerror=alert(1)&gt;&lt;/ul&gt;</li></ul>',
    );
  });
});
