import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeCrm } from '../../../test/fake-crm';
import { createOwner, tokenFrom, uniqueEmail, verifyEmailOf } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc } from '../ai/fixtures';
import { openSecret, sealSecret, signToken, verifyToken } from '../crypto/secrets';
import {
  assets,
  assetVersions,
  auditEvents,
  emailOutbox,
  formDeliveries,
  type Job,
  jobs,
  formSubmissions,
  notificationAddresses,
  siteFormSettings,
  siteRevisions,
  sites,
  users,
} from '../db/schema';
import { withOrg } from '../db/tenant';
import { allHandlers } from '../jobs/handlers';
import { JobWorker } from '../jobs/worker';
import { createEmailSendHandler, setMailDriverForTests } from '../mail';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import type { OrgContext } from '../services/context';
import { acceptInvitation, inviteMember, removeMember } from '../services/members';
import {
  addRecipient,
  askRecipient,
  deleteSubmission,
  getFormSettings,
  listSubmissions,
  removeRecipient,
  retryDelivery,
  rotateWebhookSecret,
  setWebhookPaused,
  updateFormSettings,
} from '../services/forms';
import {
  deleteAsset,
  deleteVersions,
  getAsset,
  replaceAsset,
  uploadAsset,
} from '../services/assets';
import {
  checkDraftForPublish,
  listPublications,
  requestPublish,
  restorePublication,
} from '../services/publications';
import { createPublishHandler } from '../services/publish-build';
import { getInsights } from '../services/insights';
import { applyEdit, createSite, getDraft, updateSite } from '../services/sites';
import { disableAccount, enableAccount } from '../services/suspension';
import {
  addressLink,
  answerAddress,
  ASKS_PER_ADDRESS,
  ASKS_PER_DAY,
  openAddress,
} from './addresses';
import {
  createFormDeliverHandler,
  DOCUMENT_TOKEN,
  webhookSignature,
  type DocumentToken,
} from './deliver';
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

async function get(path: string, h = host, headers: Record<string, string> = {}) {
  resetServeCacheForTests();
  const req = new Request(`http://${h}${path}`, { headers });
  const res = await serveSite(req, h, path.split('?')[0]!, deps());
  return res;
}
/** A page that the server writes itself, opened with a browser in this language */
async function notice(path: string, browser?: string) {
  const res = await get(path, host, browser ? { 'accept-language': browser } : {});
  const html = await res.text();
  return [
    res.status,
    /<html lang="(\w+)"/.exec(html)![1],
    /<h1>(.*?)<\/h1><p>(.*?)<\/p>/.exec(html)!.slice(1).join(' / '),
    />([^<]+)<\/a>/.exec(html)![1],
  ];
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

async function seedDoc(edit: (doc: ReturnType<typeof editFixtureDoc>) => void = () => undefined) {
  const doc = editFixtureDoc();
  edit(doc);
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

/** Changes the draft, without publishing it */
async function editForm(op: 'inquiry' | 'remove') {
  const { document, revision } = await getDraft(owner.ctx, siteId);
  const page = document.pages.find((p) => p.sections.some((s) => s.id === FORM))!;
  const at = { pageId: page.id, sectionId: FORM };
  await applyEdit(owner.ctx, siteId, {
    baseRevisionId: revision.id,
    ops: [
      op === 'remove'
        ? { op: 'remove_section', ...at }
        : { op: 'update_section', ...at, changes: { props: { purpose: op } } },
    ],
  });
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

/** Saves the settings; the owners of the addresses agree */
async function configure(opts: { emails?: string[]; webhook?: boolean; document?: string } = {}) {
  const saved = await updateFormSettings(owner.ctx, siteId, {
    notifyEmails: opts.emails ?? [],
    webhookUrl: opts.webhook ? `${crm.url}/hooks/voxigon` : null,
    documents: opts.document ? { [FORM]: opts.document } : {},
  });
  for (const r of saved.settings.recipients)
    if (r.state === 'waiting') await answerAddress(db, tokenOf(r.id), true, 'ja');
  return saved;
}

/** What the link in the mails to an address carries */
const tokenOf = (addressId: string, orgId = owner.ctx.orgId) =>
  new URL(addressLink(orgId, addressId)).searchParams.get('token')!;
/** With another signature for certain. The last letter of one also holds bits that do not count. */
const forged = (token: string) =>
  token.replace(/\.(.)/, (_, first: string) => (first === 'A' ? '.B' : '.A'));

async function mailsTo(email: string, kind: string) {
  return db
    .select()
    .from(emailOutbox)
    .where(and(eq(emailOutbox.toAddress, email), eq(emailOutbox.kind, kind)))
    .orderBy(desc(emailOutbox.createdAt));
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
    expect(req.path).toBe('/hooks/voxigon');
    const [sub] = await submissions();
    expect(req.headers['idempotency-key']).toBe(sub!.id);
    expect(req.headers['x-voxigon-event']).toBe('form.submitted');
    const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers['x-voxigon-signature'] ?? '');
    expect(m).not.toBeNull();
    expect(m![2]).toBe(webhookSignature(webhookSecret!, Number(m![1]), req.body));
    const payload = JSON.parse(req.body);
    expect(payload).toMatchObject({
      event: 'form.submitted',
      id: sub!.id,
      form: { id: FORM, purpose: 'document_request', page: '/contact' },
      fields: { name: '山田 10', email: 'visitor10@example.com' },
    });

    // 通知メールと資料のメール。通知への返信は、送信した人に届く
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
    expect(notify[0]!.replyTo).toBe('visitor10@example.com');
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
    // The mail is not sent any more once its link has run out
    const [mailJob] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.idempotencyKey, `email:${docMail!.id}`));
    expect(Date.parse(String(mailJob!.payload.until))).toBe(
      verifyToken<DocumentToken>(DOCUMENT_TOKEN, link![1]!)!.e * 1000,
    );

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
    expect((await get(`/_m/d/${forged(valid)}`)).status).toBe(404);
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

    // A form that sends it holds it. The links that it has sent do not
    await configure();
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
      createEmailSendHandler().run({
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

    const unreachable = 'connect ECONNREFUSED 192.0.2.25:587';
    setMailDriverForTests({
      simulated: false,
      async send(mail) {
        if (mail.to === 'sales@example.co.jp') throw new Error(unreachable);
        // What the library reports when the server does not know the address
        throw Object.assign(new Error(`all recipients were rejected: 550 5.1.1 (${unreachable})`), {
          command: 'RCPT TO',
          responseCode: 550,
        });
      },
    });
    const outboxOf = async (channel: string) =>
      (await deliveries()).find((d) => d.channel === channel)!.outboxId!;
    const [notify, document] = [await outboxOf('notify_email'), await outboxOf('document_email')];
    try {
      await expect(sendJob(notify, 1)).rejects.toThrow('ECONNREFUSED');
      // 途中の失敗は理由を残して送信待ちのまま（ジョブが送り直す）
      expect(await outbox(notify)).toMatchObject({
        status: 'pending',
        error: expect.stringContaining('ECONNREFUSED'),
      });
      // It waits: neither arrived nor failed, and nobody has to send it again
      const [waiting] = (
        await listSubmissions(owner.ctx, siteId)
      ).submissions[0]!.deliveries.filter((d) => d.channel === 'notify_email');
      expect(waiting).toMatchObject({
        mail: { status: 'pending', simulated: false, problem: null },
        canRetry: false,
      });
      await expect(retryDelivery(owner.ctx, siteId, waiting!.id)).rejects.toMatchObject({
        status: 409,
      });
      await expect(sendJob(notify, 5)).rejects.toThrow('ECONNREFUSED');
      expect((await outbox(notify)).status).toBe('failed');
      // An address that does not exist is not tried again
      await expect(sendJob(document, 1)).rejects.toThrow('ECONNREFUSED');
      expect((await outbox(document)).status).toBe('failed');
    } finally {
      setMailDriverForTests(null);
    }

    const list = await listSubmissions(owner.ctx, siteId);
    const shown = list.submissions[0]!.deliveries;
    expect(shown.map((d) => [d.channel, d.mail, d.canRetry]).sort()).toEqual([
      ['document_email', { status: 'failed', simulated: false, problem: 'refused' }, true],
      ['notify_email', { status: 'failed', simulated: false, problem: 'unsent' }, true],
    ]);
    // The words of the mail system name our own servers
    expect(JSON.stringify(list)).not.toContain('192.0.2.25');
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

describe('a document that is gone although a form is to send it', () => {
  /** Nobody can delete it while the form is there. It may have been deleted before that rule, or before the form came back */
  const lose = (assetId: string, what: 'the asset' | 'the version') =>
    withOrg(db, owner.ctx.orgId, (tx) =>
      what === 'the asset'
        ? tx.update(assets).set({ deletedAt: new Date() }).where(eq(assets.id, assetId))
        : tx
            .update(assetVersions)
            .set({ deletedAt: new Date() })
            .where(eq(assetVersions.assetId, assetId)),
    );

  it.each(['the asset', 'the version'] as const)(
    'is not promised to anybody, and can be sent later (%s)',
    async (what) => {
      const docId = await uploadPdf();
      await configure({ document: docId });
      const email = uniqueEmail('visitor');
      await submit({ name: 'Visitor', email });
      await lose(docId, what);
      await runJobs(['form.deliver']);
      expect(await mailsTo(email, 'form_document')).toEqual([]);
      const received = async () =>
        (await listSubmissions(owner.ctx, siteId)).submissions[0]!.deliveries;
      const [delivery] = await received();
      expect(delivery).toMatchObject({
        channel: 'document_email',
        status: 'failed',
        lastError: { code: 'document_missing' },
        sentAt: null,
        canRetry: true,
      });
      const [document] = (await getFormSettings(owner.ctx, siteId)).documents;
      expect(document).toMatchObject({ assetId: docId, missing: true });

      await configure({ document: await uploadPdf('new.pdf') });
      await retryDelivery(owner.ctx, siteId, delivery!.id);
      await runJobs(['form.deliver']);
      expect(await received()).toMatchObject([{ status: 'sent', lastError: null }]);
      const [mail] = await mailsTo(email, 'form_document');
      const link = /\/_m\/d\/\S+/.exec(mail!.bodyText)![0];
      expect((await get(link)).status).toBe(200);
    },
  );

  it.each(['the asset', 'the version'] as const)(
    'is named before the site is published (%s)',
    async (what) => {
      const docId = await uploadPdf();
      await configure({ document: docId });
      const codes = async () =>
        (await checkDraftForPublish(owner.ctx, siteId)).checks.map((c) => c.code);
      expect(await codes()).not.toContain('form_document_missing');
      await lose(docId, what);
      expect(await codes()).toContain('form_document_missing');
    },
  );

  it('does not keep the documents of the other forms from being chosen', async () => {
    const OTHER = 'sec_form000002';
    await seedDoc((doc) => {
      const { sections } = doc.pages.find((p) => p.sections.some((s) => s.id === FORM))!;
      const form = JSON.stringify(sections.find((s) => s.id === FORM));
      // The fields have IDs of their own
      sections.push(JSON.parse(form.replaceAll('000001', '000002')));
    });
    /** Like the page, which names the documents of the other forms too: a form that is not named sends nothing */
    const choose = async (sectionId: string, assetId: string | null) => {
      const { documents } = await getFormSettings(owner.ctx, siteId);
      const chosen = Object.fromEntries(documents.map((d) => [d.sectionId, d.assetId]));
      if (assetId) chosen[sectionId] = assetId;
      else delete chosen[sectionId];
      const { settings } = await updateFormSettings(owner.ctx, siteId, { documents: chosen });
      return Object.fromEntries(
        settings.documents.map((d) => [d.sectionId, d.missing ? 'missing' : d.assetId]),
      );
    };
    const [first, second, next] = [await uploadPdf(), await uploadPdf(), await uploadPdf()];
    await choose(FORM, first);
    await choose(OTHER, second);

    await lose(first, 'the asset');
    expect(await choose(OTHER, next)).toEqual({ [FORM]: 'missing', [OTHER]: next });
    await lose(next, 'the asset');
    expect(await choose(OTHER, null)).toEqual({ [FORM]: 'missing' });
    // A file that is not there cannot be chosen anew
    await expect(choose(OTHER, next)).rejects.toMatchObject({ code: 'not_found' });
    expect(await choose(OTHER, second)).toEqual({ [FORM]: 'missing', [OTHER]: second });
    expect(await choose(FORM, second)).toEqual({ [FORM]: second, [OTHER]: second });
  });

  it('is replaced by the current version if only the version is gone and the file is chosen again', async () => {
    const docId = await uploadPdf();
    await configure({ document: docId });
    await replaceAsset(owner.ctx, docId, { bytes: PDF, filename: 'new.pdf' });
    const again = async () => (await configure({ document: docId })).settings.documents;
    // Somebody who changes something else does not send the new version by that
    expect(await again()).toMatchObject([{ version: 1, latestVersion: 2, missing: false }]);
    await withOrg(db, owner.ctx.orgId, (tx) =>
      tx
        .update(assetVersions)
        .set({ deletedAt: new Date() })
        .where(and(eq(assetVersions.assetId, docId), eq(assetVersions.version, 1))),
    );
    expect((await getFormSettings(owner.ctx, siteId)).documents).toMatchObject([
      { version: 1, missing: true },
    ]);
    expect(await again()).toMatchObject([{ version: 2, latestVersion: null, missing: false }]);
  });

  it('cannot come about while the form is online, even if the draft has lost it', async () => {
    const docId = await uploadPdf();
    await configure({ document: docId });
    await editForm('inquiry');
    expect((await getAsset(owner.ctx, docId)).usage).toMatchObject([
      { siteId, location: '公開中のフォームで送る資料', form: '資料請求', version: 1 },
    ]);
    await expect(deleteAsset(owner.ctx, docId)).rejects.toMatchObject({ code: 'asset_in_form' });
    await publishDraft();
    await deleteAsset(owner.ctx, docId);
  });
});

describe('a form that is online and not in the draft any more', () => {
  const live = async () =>
    (await listPublications(owner.ctx, siteId)).publications.find((p) => p.live)!;
  const goBackTo = async (publicationId: string) =>
    (await restorePublication(owner.ctx, siteId, { publicationId, requestId: randomUUID() }))
      .publication;
  const missing = (p: { checks: { code: string; message: string }[] }) =>
    p.checks.filter((c) => c.code === 'form_document_missing').map((c) => c.message);
  const save = async (documents: Record<string, string | null>) =>
    (await updateFormSettings(owner.ctx, siteId, { documents })).settings;

  it('says so when its document was deleted before somebody went back to it, and can be given another one', async () => {
    const deleted = await uploadPdf();
    await configure({ document: deleted });
    await publishDraft();
    const before = await live();
    expect(missing(before)).toEqual([]);
    await editForm('remove');
    await publishDraft();
    await deleteAsset(owner.ctx, deleted);

    const NO_DOCUMENT = [
      '「資料請求｜ヒカリ照明（架空）」の資料請求フォームで送る資料がありません。申込は受け付けますが、資料は自動で送りません',
    ];
    expect(missing(await goBackTo(before.id))).toEqual(NO_DOCUMENT);
    expect(missing(await live())).toEqual(NO_DOCUMENT);
    const email = uniqueEmail('visitor');
    await submit({ name: 'Visitor', email });
    await runJobs(['form.deliver']);
    const received = async () =>
      (await listSubmissions(owner.ctx, siteId)).submissions[0]!.deliveries;
    const [delivery] = await received();
    expect(delivery).toMatchObject({ status: 'failed', lastError: { code: 'document_missing' } });

    const settings = await getFormSettings(owner.ctx, siteId);
    expect(settings.forms).toEqual([
      expect.objectContaining({
        sectionId: FORM,
        heading: '資料請求',
        pageTitle: '資料請求｜ヒカリ照明（架空）',
        purpose: 'document_request',
        hasRequiredEmail: true,
        onlineOnly: true,
      }),
    ]);
    expect(settings.documents).toMatchObject([{ sectionId: FORM, missing: true }]);

    const next = await uploadPdf('new.pdf');
    expect((await save({ [FORM]: next })).documents).toMatchObject([
      { sectionId: FORM, assetId: next, missing: false },
    ]);
    expect(missing(await live())).toEqual([]);
    await expect(deleteAsset(owner.ctx, next)).rejects.toMatchObject({ code: 'asset_in_form' });
    await retryDelivery(owner.ctx, siteId, delivery!.id);
    await runJobs(['form.deliver']);
    expect(await received()).toMatchObject([{ status: 'sent' }]);
  });

  it('is not said to lack a document that somebody has chosen since', async () => {
    const before = await live();
    expect(missing(before)).toHaveLength(1);
    await configure({ document: await uploadPdf() });
    await editForm('remove');
    await publishDraft();
    expect(missing(await goBackTo(before.id))).toEqual([]);
    expect(missing(await live())).toEqual([]);
  });

  it('goes on sending its document until somebody turns that off', async () => {
    const document = await uploadPdf();
    await configure({ document });
    await publishDraft();
    await editForm('remove');
    // Whoever does not know about it does not name it
    expect((await save({})).documents).toMatchObject([{ assetId: document }]);
    await updateSite(owner.ctx, siteId, { archived: true });
    expect((await save({ [FORM]: null })).documents).toEqual([]);
    await deleteAsset(owner.ctx, document);
    await updateSite(owner.ctx, siteId, { archived: false });

    // Once it is not online either, there is nothing to choose a document for
    await publishDraft();
    expect((await getFormSettings(owner.ctx, siteId)).forms).toEqual([]);
    await expect(save({ [FORM]: await uploadPdf() })).rejects.toMatchObject({
      code: 'form_not_found',
    });
  });

  it('can have become another form in the draft, whose document does not keep others from being chosen', async () => {
    const document = await uploadPdf();
    await configure({ document });
    const forms = async () =>
      (await getFormSettings(owner.ctx, siteId)).forms.map((f) => [f.purpose, !!f.onlineOnly]);
    expect(await forms()).toEqual([['document_request', false]]);
    await editForm('inquiry');
    expect(await forms()).toEqual([
      ['inquiry', false],
      ['document_request', true],
    ]);
    const next = await uploadPdf();
    expect((await save({ [FORM]: next })).documents).toMatchObject([{ assetId: next }]);
    await publishDraft();
    expect(await forms()).toEqual([['inquiry', false]]);
    // The page may still name it
    expect((await save({ [FORM]: next })).documents).toMatchObject([{ assetId: next }]);
    await expect(save({ [FORM]: document })).rejects.toMatchObject({ code: 'form_not_found' });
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

    // 持ち主の承諾を待っている宛先だけのときは、そう知らせる
    const { settings } = await updateFormSettings(owner.ctx, siteId, {
      notifyEmails: [uniqueEmail('desk')],
    });
    checks = (await checkDraftForPublish(owner.ctx, siteId)).checks.map((c) => c.code);
    expect(checks).toContain('form_notification_waiting');
    expect(checks).not.toContain('form_no_notification');
    await answerAddress(db, tokenOf(settings.recipients[0]!.id), true, 'ja');
    checks = (await checkDraftForPublish(owner.ctx, siteId)).checks.map((c) => c.code);
    expect(checks).not.toContain('form_notification_waiting');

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
    const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers['x-voxigon-signature']!);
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

  it('deletes the mails about a message together with it', async () => {
    await configure({ emails: ['sales@example.co.jp'], document: await uploadPdf() });
    await submit(visitor(71));
    await runJobs(['form.deliver']);
    const ids = (await deliveries()).map((d) => d.outboxId!);
    const kept = await db
      .select()
      .from(emailOutbox)
      .where(sql`${emailOutbox.id} = any(${`{${ids.join(',')}}`}::uuid[])`);
    expect(kept).toHaveLength(2);
    const [sub] = await submissions();
    await deleteSubmission(owner.ctx, siteId, sub!.id);
    const left = await db
      .select()
      .from(emailOutbox)
      .where(sql`${emailOutbox.id} = any(${`{${ids.join(',')}}`}::uuid[])`);
    expect(left).toEqual([]);
  });

  it('leaves out of a save what it does not mention', async () => {
    const docId = await uploadPdf();
    await configure({ emails: ['sales@example.co.jp'], webhook: true, document: docId });
    const { settings } = await updateFormSettings(owner.ctx, siteId, {
      notifyEmails: ['support@example.co.jp'],
    });
    expect(settings.notifyEmails).toEqual(['support@example.co.jp']);
    expect(settings.webhook).toMatchObject({ hasSecret: true });
    expect(settings.documents).toMatchObject([{ sectionId: FORM, assetId: docId }]);
    const off = await updateFormSettings(owner.ctx, siteId, { webhookUrl: null });
    expect(off.settings).toMatchObject({
      notifyEmails: ['support@example.co.jp'],
      webhook: null,
      documents: [{ assetId: docId }],
    });
    const none = await updateFormSettings(owner.ctx, siteId, { documents: {} });
    expect(none.settings.documents).toEqual([]);
  });
});

describe('addresses that are told about messages', () => {
  /** Adds an address through the screen of the settings */
  const add = async (email: string, ctx: OrgContext = owner.ctx, site = siteId) =>
    (await addRecipient(ctx, site, { email }, 'ja')).recipients.find((r) => r.email === email)!;
  const stateOf = async (email: string) =>
    (await getFormSettings(owner.ctx, siteId)).recipients.find((r) => r.email === email)?.state;
  /** Messages for an address that are being kept back. They came in one a minute */
  const keepBack = (count: number, email: string, ctx: OrgContext = owner.ctx, site = siteId) =>
    withOrg(db, ctx.orgId, async (tx) => {
      const times = Array.from({ length: count }, (_, i) => new Date(Date.UTC(2026, 0, 1, 0, i)));
      const subs = await tx
        .insert(formSubmissions)
        .values(
          times.map((createdAt) => ({
            orgId: ctx.orgId,
            siteId: site,
            sectionId: FORM,
            pageSlug: '',
            formHeading: '-',
            purpose: 'inquiry',
            fields: [],
            dedupeKey: randomUUID(),
            createdAt,
          })),
        )
        .returning();
      const rows = await tx
        .insert(formDeliveries)
        .values(
          subs.map(({ id, createdAt }) => ({
            orgId: ctx.orgId,
            siteId: site,
            submissionId: id,
            channel: 'notify_email' as const,
            target: email,
            status: 'paused' as const,
            createdAt,
          })),
        )
        .returning({ id: formDeliveries.id });
      return rows.map((r) => r.id);
    });
  const statuses = async () =>
    (await deliveries())
      .filter((d) => d.channel === 'notify_email')
      .map((d) => [d.status, d.lastError?.code ?? null]);

  /** The mail job as the worker has it. Returns what became of the job, and who got something */
  async function runMail(outboxId: string) {
    const [job] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.idempotencyKey, `email:${outboxId}`));
    const mailJob = allHandlers().find((h) => h.type === 'email.send')!;
    const sent: string[] = [];
    setMailDriverForTests({ simulated: false, send: async (mail) => void sent.push(mail.to) });
    try {
      const signal = new AbortController().signal;
      return { result: await mailJob.run({ db, job: { ...job!, attempts: 2 }, signal }), sent };
    } finally {
      setMailDriverForTests(null);
    }
  }

  it('get nothing until their owners agree, and then what was kept back', async () => {
    const email = uniqueEmail('desk');
    const added = await add(email);
    expect(added).toMatchObject({ email, state: 'waiting', canAsk: false });
    expect(added.askedAt).not.toBeNull();

    // The question names the organization and holds nothing else
    const [question, ...more] = await mailsTo(email, 'notify_address');
    expect(more).toEqual([]);
    expect(question!.subject).toBe('フォームの受信（試験）のフォームの通知を受け取りますか');
    const token = /notifications\?token=(\S+)/.exec(question!.bodyText)![1]!;

    await submit(visitor(300));
    await submit(visitor(301));
    await runJobs(['form.deliver']);
    expect(await statuses()).toEqual([
      ['paused', 'address_waiting'],
      ['paused', 'address_waiting'],
    ]);
    expect(await mailsTo(email, 'form_notify')).toEqual([]);
    // This is not a stopped connection to a CRM
    expect((await getFormSettings(owner.ctx, siteId)).pausedDeliveries).toBe(0);

    // Saving the same address once more does not send a second question
    await updateFormSettings(owner.ctx, siteId, { notifyEmails: [email] });
    expect(await mailsTo(email, 'notify_address')).toHaveLength(1);

    // Mail programs open links by themselves, so looking at the page must not count as an answer
    expect(await openAddress(db, token)).toEqual({
      email,
      orgName: 'フォームの受信（試験）',
      receives: false,
      asked: true,
    });
    expect(await stateOf(email)).toBe('waiting');

    expect(await answerAddress(db, token, true, 'ko')).toMatchObject({ receives: true });
    expect(await stateOf(email)).toBe('accepted');
    await runJobs(['form.deliver']);
    expect(await statuses()).toEqual([
      ['sent', null],
      ['sent', null],
    ]);
    const mails = await mailsTo(email, 'form_notify');
    expect(mails).toHaveLength(2);
    const mail = mails.find((m) => m.bodyText.includes('visitor300@example.com'))!;
    // In the language in which its owner answered
    expect(mail.subject).toMatch(/^\[フォームの確認\] 자료 요청이 들어왔습니다: /);
    expect(mail.bodyText).toContain('페이지 언어: 일본어');
    expect(mail.replyTo).toBe('visitor300@example.com');
    // A way to stop the mails, but no way into the app for somebody who is not a member
    expect(mail.bodyText).toContain(`알림 그만 받기: ${addressLink(owner.ctx.orgId, added.id)}`);
    expect(mail.bodyText).not.toContain('/app/');

    const audit = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.targetId, added.id)),
    );
    expect(audit.map((a) => [a.action, a.actorUserId])).toEqual([['forms.address_accepted', null]]);
  });

  it('are left alone after their owners said no, also when somebody adds them again', async () => {
    const email = uniqueEmail('no');
    const { id } = await add(email);
    await submit(visitor(310));
    await runJobs(['form.deliver']);
    expect(await answerAddress(db, tokenOf(id), false, 'en')).toMatchObject({
      receives: false,
      asked: false,
    });
    expect(await statuses()).toEqual([['skipped', 'address_declined']]);
    await submit(visitor(311));
    await runJobs(['form.deliver']);
    expect(await statuses()).toEqual([
      ['skipped', 'address_declined'],
      ['skipped', 'address_declined'],
    ]);

    expect((await askRecipient(owner.ctx, siteId, id, 'ja')).recipients[0]).toMatchObject({
      state: 'declined',
      canAsk: false,
    });
    await removeRecipient(owner.ctx, siteId, id);
    expect(await add(email)).toMatchObject({ id, state: 'declined' });
    expect(await mailsTo(email, 'notify_address')).toHaveLength(1);
    expect(await mailsTo(email, 'form_notify')).toEqual([]);

    // Its owner can still change that, with the same link
    expect(await answerAddress(db, tokenOf(id), true, 'en')).toMatchObject({ receives: true });
    await submit(visitor(312));
    await runJobs(['form.deliver']);
    expect(await mailsTo(email, 'form_notify')).toHaveLength(1);
  });

  it('need no question if they belong to members, who are written to in their language', async () => {
    const [me] = await db.select().from(users).where(eq(users.id, owner.user.id));
    await db.update(users).set({ uiLocale: 'en' }).where(eq(users.id, me!.id));
    const added = await add(me!.email);
    expect(added).toMatchObject({ state: 'member', askedAt: null, canAsk: false });
    expect(await mailsTo(me!.email, 'notify_address')).toEqual([]);
    await submit(visitor(320));
    await runJobs(['form.deliver']);
    const [mail] = await mailsTo(me!.email, 'form_notify');
    expect(mail!.subject).toMatch(/^\[フォームの確認\] New document request: /);
    expect(mail!.bodyText).toContain('Reply to this email to answer visitor320@example.com.');
    expect(mail!.bodyText).toContain(`/app/${owner.org.slug}/sites/${siteId}/forms`);
    // Members can stop the mails too
    expect(await answerAddress(db, tokenOf(added.id), false, 'en')).toMatchObject({
      receives: false,
      asked: false,
    });
    expect(await stateOf(me!.email)).toBe('declined');
    await answerAddress(db, tokenOf(added.id), true, 'en');
    await db.update(users).set({ uiLocale: null }).where(eq(users.id, me!.id));
  });

  it('of people who join get what was kept back, and nothing more once they have left', async () => {
    const colleague = await createOwner(db, { email: uniqueEmail('colleague') });
    const email = colleague.user.email;
    expect(await add(email)).toMatchObject({ state: 'waiting' });
    await submit(visitor(330));
    await runJobs(['form.deliver']);
    expect(await statuses()).toEqual([['paused', 'address_waiting']]);

    await inviteMember(owner.ctx, { email, role: 'editor' });
    const [invitation] = await mailsTo(email, 'invitation');
    await acceptInvitation(db, colleague.user.id, tokenFrom(invitation!.bodyText));
    expect(await stateOf(email)).toBe('member');
    await runJobs(['form.deliver']);
    expect(await statuses()).toEqual([['sent', null]]);

    // Even with their own yes: it was given as a member
    const { recipients } = await getFormSettings(owner.ctx, siteId);
    await answerAddress(db, tokenOf(recipients[0]!.id), true, 'ja');
    expect(await stateOf(email)).toBe('accepted');
    await removeMember(owner.ctx, colleague.user.id);
    expect((await getFormSettings(owner.ctx, siteId)).recipients[0]).toMatchObject({
      state: 'waiting',
      askedAt: null,
      canAsk: true,
    });
    await submit(visitor(331));
    await runJobs(['form.deliver']);
    expect(await mailsTo(email, 'form_notify')).toHaveLength(1);
  });

  it('of a member whose account is stopped wait, and get everything once the stop is lifted', async () => {
    const colleague = await createOwner(db, { email: uniqueEmail('stopped') });
    const email = colleague.user.email;
    await inviteMember(owner.ctx, { email, role: 'editor' });
    const [invitation] = await mailsTo(email, 'invitation');
    await acceptInvitation(db, colleague.user.id, tokenFrom(invitation!.bodyText));
    expect(await add(email)).toMatchObject({ state: 'member' });

    // One mail is waiting for the mail service when the stop comes, the other message comes in during the stop
    await submit(visitor(335));
    await runJobs(['form.deliver']);
    const [first] = await deliveries();
    const byOperator = { db, user: null };
    await disableAccount(byOperator, email, 'Phishing');
    await runMail(first!.outboxId!);
    await submit(visitor(336));
    await runJobs(['form.deliver']);
    expect(await statuses()).toEqual([
      ['paused', 'address_waiting'],
      ['paused', 'address_waiting'],
    ]);

    await enableAccount(byOperator, email);
    await runJobs(['form.deliver']);
    expect(await statuses()).toEqual([
      ['sent', null],
      ['sent', null],
    ]);
    const texts = (await mailsTo(email, 'form_notify')).map((m) => m.bodyText).join();
    expect(texts).toContain('visitor335@example.com');
    expect(texts).toContain('visitor336@example.com');
  });

  it('of members count from the moment in which they are confirmed', async () => {
    const fresh = await createOwner(db, { email: uniqueEmail('fresh'), verified: false });
    const email = fresh.user.email;
    const { site } = await createSite(fresh.ctx, { name: '最初のサイト' });
    expect(await add(email, fresh.ctx, site.id)).toMatchObject({ state: 'waiting' });
    const [kept] = await keepBack(1, email, fresh.ctx, site.id);
    await verifyEmailOf(db, email);
    expect((await getFormSettings(fresh.ctx, site.id)).recipients).toMatchObject([
      { state: 'member' },
    ]);
    const [delivery] = await withOrg(db, fresh.ctx.orgId, (tx) =>
      tx.select().from(formDeliveries).where(eq(formDeliveries.id, kept!)),
    );
    expect(delivery!.status).toBe('pending');
  });

  it('are asked again only on request, not too soon and not too often', async () => {
    const email = uniqueEmail('slow');
    const { id } = await add(email);
    const ask = () => askRecipient(owner.ctx, siteId, id, 'en');
    await expect(ask()).rejects.toMatchObject({ status: 429 });
    const later = () =>
      withOrg(db, owner.ctx.orgId, (tx) =>
        tx
          .update(notificationAddresses)
          .set({ askedAt: sql`now() - interval '11 minutes'` })
          .where(eq(notificationAddresses.id, id)),
      );
    for (let sent = 1; sent < ASKS_PER_ADDRESS; sent++) {
      await later();
      expect((await ask()).recipients.find((r) => r.id === id)).toMatchObject({ canAsk: false });
    }
    const mails = await mailsTo(email, 'notify_address');
    expect(mails).toHaveLength(ASKS_PER_ADDRESS);
    expect(mails[0]!.subject).toContain('Receive form messages from');
    await later();
    await expect(ask()).rejects.toMatchObject({ status: 429 });

    // The limit holds for the address, whoever asks
    const other = await createOwner(db, { orgName: '別の組織' });
    const { site } = await createSite(other.ctx, { name: '別のサイト' });
    expect(await add(email, other.ctx, site.id)).toMatchObject({
      state: 'waiting',
      askedAt: null,
      canAsk: true,
    });
    expect(await mailsTo(email, 'notify_address')).toHaveLength(ASKS_PER_ADDRESS);

    // And one organization cannot write to more than a few strangers a day
    const many = Array.from({ length: 10 }, () => uniqueEmail('many'));
    for (let sent = 0; sent < ASKS_PER_DAY; sent += many.length)
      await updateFormSettings(other.ctx, site.id, {
        notifyEmails: many.map((m) => `${sent}-${m}`),
      });
    const [last] = (
      await updateFormSettings(other.ctx, site.id, { notifyEmails: [uniqueEmail('last')] })
    ).settings.recipients;
    expect(last).toMatchObject({ state: 'waiting', askedAt: null });
    expect(await mailsTo(last!.email, 'notify_address')).toEqual([]);
  });

  it('that a site does not use any more get nothing, and their links end', async () => {
    const email = uniqueEmail('gone');
    const { id } = await add(email);
    await submit(visitor(340));
    await runJobs(['form.deliver']);
    await removeRecipient(owner.ctx, siteId, id);
    expect(await statuses()).toEqual([['skipped', 'address_removed']]);
    expect(await openAddress(db, tokenOf(id))).toBeNull();
    expect(await answerAddress(db, tokenOf(id), true, 'ja')).toBeNull();

    // A message that is on its way at that moment is not sent either
    const again = await add(email);
    await answerAddress(db, tokenOf(again.id), true, 'ja');
    await submit(visitor(341));
    await removeRecipient(owner.ctx, siteId, again.id);
    await runJobs(['form.deliver']);
    expect((await statuses()).map(([, code]) => code)).toEqual([
      'address_removed',
      'address_removed',
    ]);
    expect(await mailsTo(email, 'form_notify')).toEqual([]);

    // One answer is enough for all sites, so it lasts as long as one of them uses the address
    const kept = await add(email);
    await answerAddress(db, tokenOf(kept.id), true, 'ja');
    const { site } = await createSite(owner.ctx, { name: '二つ目のサイト' });
    expect(await add(email, owner.ctx, site.id)).toMatchObject({ id: kept.id, state: 'accepted' });
    await removeRecipient(owner.ctx, siteId, kept.id);
    expect(await openAddress(db, tokenOf(kept.id))).toMatchObject({ receives: true });
    await removeRecipient(owner.ctx, site.id, kept.id);
    expect(await openAddress(db, tokenOf(kept.id))).toBeNull();
  });

  describe('while a mail to them waits for the mail service', () => {
    /** One message, whose mail is waiting */
    async function waitingFor(emails: string[], n: number) {
      await configure({ emails });
      await submit(visitor(n));
      await runJobs(['form.deliver']);
      const [delivery] = await deliveries();
      expect(delivery).toMatchObject({ status: 'sent', outboxId: expect.any(String) });
      return delivery!;
    }
    const kept = async (outboxId: string) =>
      (await db.select().from(emailOutbox).where(eq(emailOutbox.id, outboxId))).length;

    it('get it if nothing has changed', async () => {
      const email = uniqueEmail('desk');
      const { outboxId } = await waitingFor([email], 350);
      expect((await runMail(outboxId!)).sent).toEqual([email]);
      expect(await statuses()).toEqual([['sent', null]]);
    });

    it('do not get it if the site no longer uses them', async () => {
      const email = uniqueEmail('desk');
      const { outboxId } = await waitingFor([email], 351);
      await updateFormSettings(owner.ctx, siteId, { notifyEmails: [] });
      expect(await runMail(outboxId!)).toEqual({ result: { held: 'address_removed' }, sent: [] });
      expect(await statuses()).toEqual([['skipped', 'address_removed']]);
      // It holds what the visitor wrote
      expect(await kept(outboxId!)).toBe(0);
      const [shown] = (await listSubmissions(owner.ctx, siteId)).submissions[0]!.deliveries;
      expect(shown).toMatchObject({ status: 'skipped', sentAt: null, mail: null, canRetry: false });
    });

    it('do not get it if their owners have said no', async () => {
      const email = uniqueEmail('desk');
      const { outboxId } = await waitingFor([email], 352);
      const { recipients } = await getFormSettings(owner.ctx, siteId);
      await answerAddress(db, tokenOf(recipients[0]!.id), false, 'ja');
      expect(await runMail(outboxId!)).toEqual({ result: { held: 'address_declined' }, sent: [] });
      expect(await statuses()).toEqual([['skipped', 'address_declined']]);
    });

    it('get it later if they belonged to a member who left, and only if they agree', async () => {
      const colleague = await createOwner(db, { email: uniqueEmail('leaver') });
      const email = colleague.user.email;
      await inviteMember(owner.ctx, { email, role: 'editor' });
      const [invitation] = await mailsTo(email, 'invitation');
      await acceptInvitation(db, colleague.user.id, tokenFrom(invitation!.bodyText));
      const { outboxId } = await waitingFor([email], 353);
      await removeMember(owner.ctx, colleague.user.id);
      expect(await runMail(outboxId!)).toEqual({ result: { held: 'address_waiting' }, sent: [] });
      expect(await statuses()).toEqual([['paused', 'address_waiting']]);

      const { recipients } = await getFormSettings(owner.ctx, siteId);
      await answerAddress(db, tokenOf(recipients[0]!.id), true, 'ja');
      await runJobs(['form.deliver']);
      const [again] = await deliveries();
      expect(again!.outboxId).not.toBe(outboxId);
      expect((await runMail(again!.outboxId!)).sent).toEqual([email]);
    });

    it('do not get a message that has been deleted with its site, nor does the visitor', async () => {
      const email = uniqueEmail('desk');
      await configure({ emails: [email], document: await uploadPdf() });
      await submit(visitor(354));
      await runJobs(['form.deliver']);
      const ids = (await deliveries()).map((d) => d.outboxId!);
      expect(ids).toHaveLength(2);
      await withOrg(db, owner.ctx.orgId, (tx) =>
        tx.delete(formDeliveries).where(eq(formDeliveries.siteId, siteId)),
      );
      for (const id of ids) {
        expect(await runMail(id)).toEqual({ result: { held: 'replaced' }, sent: [] });
        expect(await kept(id)).toBe(0);
      }
    });
  });

  it('belong to one organization: a link does not reach those of another one', async () => {
    const { id } = await add(uniqueEmail('mine'));
    const other = await createOwner(db, { orgName: '別の組織' });
    expect(await openAddress(db, tokenOf(id, other.ctx.orgId))).toBeNull();
    expect(await answerAddress(db, tokenOf(id, other.ctx.orgId), true, 'ja')).toBeNull();
    expect(await openAddress(db, forged(tokenOf(id)))).toBeNull();
    expect(await openAddress(db, signToken('share', { o: owner.ctx.orgId, i: id }))).toBeNull();
    const editor: OrgContext = { ...owner.ctx, role: 'editor' };
    for (const attempt of [
      addRecipient(editor, siteId, { email: uniqueEmail() }, 'ja'),
      removeRecipient(editor, siteId, id),
      askRecipient(editor, siteId, id, 'ja'),
    ])
      await expect(attempt).rejects.toMatchObject({ status: 403 });
    await expect(askRecipient(other.ctx, siteId, id, 'ja')).rejects.toMatchObject({ status: 404 });
  });

  it('get the newest fifty of a long wait, in the order in which they came', async () => {
    const email = uniqueEmail('late');
    const { id } = await add(email);
    const [first] = await keepBack(53, email);
    await answerAddress(db, tokenOf(id), true, 'ja');
    const all = (await deliveries()).sort((a, b) => +a.createdAt - +b.createdAt);
    expect(all[0]!.id).toBe(first);
    expect(all.map((d) => d.status)).toEqual([
      ...Array.from({ length: 3 }, () => 'skipped'),
      ...Array.from({ length: 50 }, () => 'pending'),
    ]);
    expect(all[0]!.lastError?.code).toBe('address_late');
  });

  it('do not hold up a connection to a CRM, nor does it send their messages', async () => {
    const email = uniqueEmail('beside');
    await configure({ webhook: true });
    await add(email);
    await setWebhookPaused(owner.ctx, siteId, true);
    await submit(visitor(350));
    await runJobs(['form.deliver']);
    expect((await getFormSettings(owner.ctx, siteId)).pausedDeliveries).toBe(1);
    expect((await setWebhookPaused(owner.ctx, siteId, false)).resumed).toBe(1);
    await runJobs(['form.deliver']);
    expect(crm.requests).toHaveLength(1);
    expect(await statuses()).toEqual([['paused', 'address_waiting']]);

    // Without the connection nothing would ever send what waits for it
    await setWebhookPaused(owner.ctx, siteId, true);
    await submit(visitor(351));
    await updateFormSettings(owner.ctx, siteId, { webhookUrl: null });
    const crmStates = (await deliveries()).filter((d) => d.channel === 'webhook');
    expect(crmStates.map((d) => [d.status, d.lastError?.code ?? null]).sort()).toEqual([
      ['sent', null],
      ['skipped', 'webhook_not_set'],
    ]);
  });

  it('visitors get their document in the language of the page', async () => {
    await configure({ document: await uploadPdf() });
    for (const [lang, subject] of [
      ['en', 'Your document from フォームの確認'],
      ['ko', '[フォームの確認] 요청하신 자료를 보내 드립니다'],
    ] as const) {
      const email = uniqueEmail(`visitor-${lang}`);
      await submit({ name: 'Visitor', email });
      await withOrg(db, owner.ctx.orgId, (tx) =>
        tx.update(formSubmissions).set({ lang }).where(eq(formSubmissions.requesterEmail, email)),
      );
      await runJobs(['form.deliver']);
      expect((await mailsTo(email, 'form_document'))[0]!.subject).toBe(subject);
    }
    // The language of the page is recorded, also for a site in one language
    await submit(visitor(360));
    const [sub] = (await submissions()).filter((s) => s.requesterEmail?.startsWith('visitor360'));
    expect(sub!.lang).toBe('ja');
  });

  it('a link to a document that no longer works says so in the language of the request', async () => {
    const document = await uploadPdf();
    await configure({ document });
    await submit(visitor(370));
    const [sub] = await submissions();
    const link = (seconds: number, version = 1) =>
      `/_m/d/${signToken(DOCUMENT_TOKEN, {
        s: sub!.id,
        a: document,
        v: version,
        e: Math.floor(Date.now() / 1000) + seconds,
      })}`;
    const requestedIn = (lang: 'ja' | 'en' | 'ko' | null) =>
      withOrg(db, owner.ctx.orgId, (tx) =>
        tx.update(formSubmissions).set({ lang }).where(eq(formSubmissions.id, sub!.id)),
      );
    const EXPIRED = {
      ja: [
        410,
        'ja',
        'リンクの有効期限が切れました / お手数ですが、もう一度資料請求のフォームからお申し込みください。',
        'トップページへ',
      ],
      en: [
        410,
        'en',
        'This link has expired / Please request the document again with the form.',
        'Go to the home page',
      ],
      ko: [
        410,
        'ko',
        '링크의 유효 기간이 지났습니다 / 양식에서 자료를 다시 요청해 주세요.',
        '홈페이지로',
      ],
    };
    const MISSING = {
      ja: [404, 'ja', '資料が見つかりません / リンクが正しいかご確認ください。', 'トップページへ'],
      en: [
        404,
        'en',
        'Document not found / Please check that the link is correct.',
        'Go to the home page',
      ],
      ko: [404, 'ko', '자료를 찾을 수 없습니다 / 링크가 맞는지 확인해 주세요.', '홈페이지로'],
    };
    // The link is right, only the file has been deleted
    const GONE = {
      ja: [
        404,
        'ja',
        'この資料はご覧いただけなくなりました / お手数ですが、もう一度資料請求のフォームからお申し込みください。',
        'トップページへ',
      ],
      en: [
        404,
        'en',
        'This document is no longer available / Please request the document again with the form.',
        'Go to the home page',
      ],
      ko: [
        404,
        'ko',
        '이 자료는 더 이상 제공되지 않습니다 / 양식에서 자료를 다시 요청해 주세요.',
        '홈페이지로',
      ],
    };
    // The next version is sent now. The file of the deleted one stays in the storage for a while
    expect((await get(link(60))).status).toBe(200);
    await replaceAsset(owner.ctx, document, { bytes: PDF, filename: 'new.pdf' });
    await configure();
    await configure({ document });
    await deleteVersions(owner.ctx, document, [1]);
    for (const lang of ['ja', 'en', 'ko'] as const) {
      // Like the mail with the link, whatever the browser prefers
      const other = lang === 'ko' ? 'en' : 'ko';
      await requestedIn(lang);
      expect(await notice(link(-1), other)).toEqual(EXPIRED[lang]);
      expect(await notice(link(60), other)).toEqual(GONE[lang]);
      // Nobody knows the request, or it is from before its language was recorded
      expect(await notice('/_m/d/%zz', lang)).toEqual(MISSING[lang]);
      expect(await notice(forged(link(60)), lang)).toEqual(MISSING[lang]);
      await requestedIn(null);
      expect(await notice(link(-1), lang)).toEqual(EXPIRED[lang]);
      expect(await notice(link(60), lang)).toEqual(GONE[lang]);
    }
    expect((await get(link(60, 2))).status).toBe(200);
    await configure();
    await deleteAsset(owner.ctx, document);
    expect(await notice(link(60, 2), 'ko')).toEqual(GONE.ko);
    expect(await notice('/_m/d/x')).toEqual(MISSING.ja);
    await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.delete(formSubmissions).where(eq(formSubmissions.id, sub!.id)),
    );
    expect(await notice(link(-1), 'en-GB')).toEqual(EXPIRED.en);
    expect(await notice(link(60), 'en-GB')).toEqual(MISSING.en);
  });

  it('a form that has gone meanwhile answers in the language of the page, else in that of the browser', async () => {
    const GONE = {
      ja: [
        404,
        'ja',
        'フォームが見つかりません / ページを読み込み直してください。',
        'トップページへ',
      ],
      en: [404, 'en', 'Form not found / Please reload the page.', 'Go to the home page'],
      ko: [404, 'ko', '양식을 찾을 수 없습니다 / 페이지를 다시 불러와 주세요.', '홈페이지로'],
    };
    expect(await notice('/_m/f/sec_gone0001?l=ko', 'en')).toEqual(GONE.ko);
    expect(await notice('/_m/f/sec_gone0001', 'en-US,en;q=0.9')).toEqual(GONE.en);
    expect(await notice('/_m/f/sec_gone0001?l=xx', 'ko')).toEqual(GONE.ko);
    expect(await notice('/_m/f/sec_gone0001')).toEqual(GONE.ja);
    // A form that is there has the language of its page
    expect((await notice(`/_m/f/${FORM}/done?l=ko`, 'ko')).slice(0, 2)).toEqual([200, 'ja']);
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
