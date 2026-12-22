/** Enterprise inquiries (T-104): from the public form to the operators, and their deletion */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/v1/sales/inquiries/route';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import { closeDb, type Database } from '../db/client';
import { emailOutbox, jobs, rateLimits, salesInquiries, users } from '../db/schema';
import { withSystem } from '../db/tenant';
import { alertForJobFailure } from '../ops/alerts';
import { JobWorker } from '../jobs/worker';
import { log } from '../log';
import { requireOperator, type OperatorContext } from './extension-review';
import {
  opsDeleteInquiry,
  opsListInquiries,
  opsSetInquiryStatus,
  receiveInquiry,
  SALES_PURGE_JOB,
  salesPurgeHandler,
} from './sales';

// The route reads the headers and cookies of the current request from Next.js
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => new Map(),
}));

let b: BillingFixture;
let db: Database;
let op: OperatorContext;
beforeAll(async () => {
  await closeDb();
  b = await startBilling();
  ({ db } = b);
  const { user } = await createOwner(db, { orgName: '運営（試験・相談）' });
  await withSystem(db, (tx) =>
    tx.update(users).set({ platformRole: 'operator' }).where(eq(users.id, user.id)),
  );
  const [u] = await withSystem(db, (tx) => tx.select().from(users).where(eq(users.id, user.id)));
  op = requireOperator(db, u!);
});
afterAll(async () => {
  await closeDb();
  await b.stop();
});
beforeEach(async () => {
  await withSystem(db, (tx) => tx.delete(salesInquiries));
  await db.delete(rateLimits);
  await db.delete(emailOutbox);
  await db.delete(jobs);
});

const DAY = 86_400_000;
const input = (over: Record<string, unknown> = {}) => ({
  requestId: `inq_${randomUUID().replace(/-/g, '')}`,
  company: '相談の会社',
  name: '相談 花子',
  email: 'hanako@example.test',
  message: 'サイトは30件、メンバーは50人の予定です。\n4月から使い始めたいです。',
  ...over,
});
const stored = () => withSystem(db, (tx) => tx.select().from(salesInquiries));
const mails = () =>
  db
    .select()
    .from(emailOutbox)
    .where(and(eq(emailOutbox.toAddress, op.user.email), eq(emailOutbox.kind, 'sales.inquiry')));
const send = (over: Record<string, unknown> = {}, now?: Date) =>
  receiveInquiry(db, input(over), { locale: 'ja', now });

describe('an inquiry', () => {
  it('is stored as typed, with the day of its deletion, and announced to the operators', async () => {
    const now = new Date('2031-04-01T00:00:00Z');
    await receiveInquiry(db, input({ company: '  相談の会社  ' }), { locale: 'ko', now });
    const [row] = await stored();
    expect(row).toMatchObject({
      company: '相談の会社',
      name: '相談 花子',
      email: 'hanako@example.test',
      message: 'サイトは30件、メンバーは50人の予定です。\n4月から使い始めたいです。',
      locale: 'ko',
      status: 'new',
      handledBy: null,
      purgeAfter: new Date(now.getTime() + 365 * DAY),
    });
    const [mail, ...more] = await mails();
    expect(more).toEqual([]);
    expect(mail!.subject).toBe('［運営］Enterprise の相談が届きました');
    expect(mail!.bodyText).toContain(`http://127.0.0.1:3999/ops/inquiries?inquiry=${row!.id}`);
    // A name or a text would stay in the mail queue after the inquiry is deleted
    expect(`${mail!.subject}${mail!.bodyText}`).not.toMatch(/相談の会社|花子|hanako|30件/);
    const [purge] = await db.select().from(jobs).where(eq(jobs.type, SALES_PURGE_JOB));
    expect(purge).toMatchObject({ runAt: row!.purgeAfter, payload: {} });
  });

  it('stays one when the browser sends it twice', async () => {
    const same = input();
    const results = await Promise.all(
      [1, 2, 3].map(() => receiveInquiry(db, same, { locale: 'ja' })),
    );
    expect(results).toEqual(Array(3).fill({ received: true }));
    expect(await stored()).toHaveLength(1);
    expect(await mails()).toHaveLength(1);
  });

  it('from a robot is dropped, and the robot does not learn it', async () => {
    expect(await send({ _hp: 'https://spam.example' })).toEqual(await send({ _hp: '' }));
    // Also if the rest would be refused
    await send({ _hp: 'x', email: 'nobody' });
    expect(await stored()).toHaveLength(1);
  });

  it('is refused with HTML in any field', async () => {
    for (const over of [
      { message: 'こちら <a href="https://spam.example">リンク</a>' },
      { message: '<script>alert(1)</script>' },
      { message: '太字は</b>ここまで' },
      { message: '<!-- x -->' },
      { message: 'a<br/>b' },
      { message: '<IMG\nsrc=x onerror=alert(1)>' },
      { company: '<b>会社</b>' },
      { name: '花子<i>' },
    ])
      await expect(send(over), JSON.stringify(over)).rejects.toMatchObject({
        status: 400,
        code: 'inquiry_html',
      });
    expect(await stored()).toEqual([]);
  });

  it('may contain what people write', async () => {
    for (const message of [
      'サイトは 3 < n < 30 件です',
      '費用 <10万円 を希望、期間 > 1年',
      '署名：山田 <yamada@example.co.jp>\n<https://example.co.jp>',
      '<会社名> は仮です & "引用" も',
      'x'.repeat(4_000),
    ])
      await expect(send({ message }), message.slice(0, 40)).resolves.toEqual({ received: true });
    expect(await stored()).toHaveLength(5);
  });

  it('has to be complete and within the limits', async () => {
    for (const over of [
      { company: '' },
      { company: '   ' },
      { company: 'あ'.repeat(101) },
      { company: '会社\nBcc: all@example.test' },
      { name: '' },
      { name: 'あ'.repeat(81) },
      { email: '' },
      { email: 'hanako' },
      { email: `${'a'.repeat(250)}@example.test` },
      { email: 'a@example.test\nBcc: b@example.test' },
      { message: '' },
      { message: 'x'.repeat(4_001) },
      { message: 'x\u0000y' },
      { message: { text: 'x' } },
      { requestId: '' },
    ])
      await expect(send(over), JSON.stringify(over).slice(0, 60)).rejects.toMatchObject({
        name: 'ZodError',
      });
    expect(await stored()).toEqual([]);
    expect(await mails()).toEqual([]);
  });

  it('that nobody is told about shows up in the log', async () => {
    const error = vi.spyOn(log, 'error').mockImplementation(() => undefined);
    await withSystem(db, (tx) =>
      tx.update(users).set({ disabledAt: new Date() }).where(eq(users.id, op.user.id)),
    );
    try {
      await send();
      const [row] = await stored();
      expect(error).toHaveBeenCalledWith('sales.inquiry_no_operator', { inquiryId: row!.id });
    } finally {
      error.mockRestore();
      await withSystem(db, (tx) =>
        tx.update(users).set({ disabledAt: null }).where(eq(users.id, op.user.id)),
      );
    }
  });
});

describe('POST /api/v1/sales/inquiries', () => {
  const ORIGIN = 'http://127.0.0.1:3999';
  async function post(body: unknown, headers: Record<string, string> = {}) {
    const req = new NextRequest(`${ORIGIN}/api/v1/sales/inquiries`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        'x-forwarded-for': '203.0.113.10',
        ...headers,
      },
      body: JSON.stringify(body),
    });
    request.headers = req.headers;
    const res = await POST(req, { params: Promise.resolve({}) });
    return { res, body: (await res.json()) as { error?: { code: string; message: string } } };
  }

  it('takes an inquiry without a session, in the language of the browser', async () => {
    const { res, body } = await post(input(), { 'accept-language': 'en-US,en;q=0.9' });
    expect(res.status).toBe(200);
    expect(body).toEqual({ received: true });
    expect((await stored())[0]).toMatchObject({ locale: 'en' });
    const refused = await post(input({ message: '<b>x</b>' }), { 'accept-language': 'ko' });
    expect(refused.res.status).toBe(400);
    expect(refused.body.error).toMatchObject({
      code: 'inquiry_html',
      message: 'HTML 태그는 보낼 수 없습니다. 태그를 지우고 다시 보내세요.',
    });
  });

  it('refuses forms of other sites', async () => {
    const { res } = await post(input(), { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    // A plain form of another site can send this without asking the browser
    const form = await post(input(), { origin: 'null', 'content-type': 'text/plain' });
    expect(form.res.status).toBe(403);
    expect(await stored()).toEqual([]);
  });

  it('takes five an hour from one visitor, without storing the address', async () => {
    for (let i = 0; i < 5; i++) expect((await post(input())).res.status).toBe(200);
    const { res, body } = await post(input());
    expect(res.status).toBe(429);
    expect(body.error!.code).toBe('rate_limited');
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(3_000);
    expect((await post(input(), { 'x-forwarded-for': '203.0.113.11' })).res.status).toBe(200);
    expect(await stored()).toHaveLength(6);
    const keys = (await db.select().from(rateLimits)).map((r) => r.key);
    expect(keys).toHaveLength(3);
    expect(keys.join()).not.toContain('203.0.113');
  });

  it('protects the operators from a flood out of many addresses', async () => {
    await post(input());
    await db.update(rateLimits).set({ count: 60 }).where(eq(rateLimits.key, 'inquiry'));
    const { res } = await post(input(), { 'x-forwarded-for': '203.0.113.12' });
    expect(res.status).toBe(429);
    expect(await stored()).toHaveLength(1);
  });
});

describe('operators', () => {
  it('see the inquiries by status, newest first, and note what became of them', async () => {
    await send({ company: '先' });
    await send({ company: '後' });
    await withSystem(db, (tx) =>
      tx
        .update(salesInquiries)
        .set({ createdAt: new Date(Date.now() - DAY) })
        .where(eq(salesInquiries.company, '先')),
    );
    const all = await opsListInquiries(op, 'all');
    expect(all.inquiries.map((i) => i.company)).toEqual(['後', '先']);
    expect(all.counts).toEqual({ new: 2 });

    const first = all.inquiries[1]!;
    await opsSetInquiryStatus(op, first.id, { status: 'contacted' });
    expect((await opsListInquiries(op, null)).inquiries.map((i) => i.company)).toEqual(['後']);
    const contacted = await opsListInquiries(op, 'contacted');
    expect(contacted.inquiries).toHaveLength(1);
    expect(contacted.inquiries[0]).toMatchObject({
      company: '先',
      message: first.message,
      handledByName: op.user.displayName,
    });
    expect(contacted.counts).toEqual({ new: 1, contacted: 1 });
    await expect(opsSetInquiryStatus(op, first.id, { status: 'won' })).rejects.toThrow();
  });

  it('delete one at the request of the person', async () => {
    await send();
    const [row] = await stored();
    await opsDeleteInquiry(op, row!.id);
    expect(await stored()).toEqual([]);
    await expect(opsSetInquiryStatus(op, row!.id, { status: 'closed' })).rejects.toMatchObject({
      status: 404,
    });
    await expect(opsDeleteInquiry(op, 'x')).rejects.toMatchObject({ status: 404 });
  });

  it('are the only ones', async () => {
    const { user } = await createOwner(db, { orgName: '運営者ではない' });
    const [u] = await withSystem(db, (tx) => tx.select().from(users).where(eq(users.id, user.id)));
    expect(() => requireOperator(db, u!)).toThrow(/運営者だけ/);
    expect(() => requireOperator(db, null)).toThrow(/運営者だけ/);
    // Code that runs for an organization does not reach the table at all (row-level security)
    await send();
    expect(await db.select().from(salesInquiries)).toEqual([]);
  });
});

describe('the deletion', () => {
  const work = () =>
    new JobWorker({ db, handlers: [salesPurgeHandler], leaseMs: 10_000 }).runOnce();

  it('comes with the date, whatever became of the inquiry, and leaves the others', async () => {
    const yearAgo = new Date(Date.now() - 365 * DAY - 1_000);
    await send({ company: '期限を過ぎた' }, yearAgo);
    await send({ company: '対応した' }, yearAgo);
    await send({ company: '新しい' });
    const done = (await stored()).find((i) => i.company === '対応した')!;
    await withSystem(db, (tx) =>
      tx.update(salesInquiries).set({ status: 'contacted' }).where(eq(salesInquiries.id, done.id)),
    );
    // Not shown any more, even before the job runs
    expect((await opsListInquiries(op, 'all')).inquiries.map((i) => i.company)).toEqual(['新しい']);
    expect((await opsListInquiries(op, 'all')).counts).toEqual({ new: 1 });

    // One run catches up on all that are due
    expect(await work()).toBe(true);
    expect((await stored()).map((i) => i.company)).toEqual(['新しい']);
    expect(await work()).toBe(true);
    // The job of the new one waits for its date
    expect(await work()).toBe(false);
    const states = await db.execute(
      sql`select status, count(*)::int as n from jobs where type = ${SALES_PURGE_JOB} group by status order by status`,
    );
    expect(states.rows).toEqual([
      { status: 'queued', n: 1 },
      { status: 'succeeded', n: 2 },
    ]);
  });

  it('that fails for good is reported to the operators', () => {
    const alert = alertForJobFailure(
      { id: randomUUID(), type: SALES_PURGE_JOB, orgId: null, attempts: 5 },
      { code: 'unexpected', message: 'db down', retryable: true },
    );
    expect(alert).toMatchObject({ kind: 'job.failed', key: SALES_PURGE_JOB });
  });

  it('follows the configured number of days', async () => {
    b.configure({ SALES_INQUIRY_RETENTION_DAYS: '90' });
    try {
      const now = new Date('2031-01-01T00:00:00Z');
      await send({}, now);
      expect((await stored())[0]!.purgeAfter).toEqual(new Date('2031-04-01T00:00:00Z'));
    } finally {
      b.configure({ SALES_INQUIRY_RETENTION_DAYS: undefined });
    }
  });
});
