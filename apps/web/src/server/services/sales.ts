/**
 * Enterprise inquiries (T-104). They come from people who may have no account, so no organization owns them: the table
 * opens to system-level transactions only, and only operators see it.
 *
 * - Stored is what the person typed and the language of the form. No IP address and nothing about the browser.
 * - The mail to the operators only says that something arrived. A name or a text would stay in the mail queue after the
 *   inquiry itself is gone.
 * - Every inquiry is deleted SALES_INQUIRY_RETENTION_DAYS after it arrived, whatever became of it.
 */
import { desc, eq, gt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { UiLocale } from '@/i18n/locales';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import { salesInquiries, salesInquiryStatus, users } from '../db/schema';
import { withSystem } from '../db/tenant';
import { AppError, notFound } from '../errors';
import { rule } from '../i18n-errors';
import { HONEYPOT } from '../forms/submit';
import { enqueueJob } from '../jobs/queue';
import type { JobHandler } from '../jobs/worker';
import { log } from '../log';
import { notifyOperators } from './billing';
import type { OperatorContext } from './extension-review';

/** One line of text. It must not break out of its line in a mail or a list */
const line = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label}を入力してください`)
    .max(max, `${label}は${max}文字以内で入力してください`)
    .regex(/^\P{Cc}*$/u, `${label}に改行や制御文字は使えません`);

const InquiryInput = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/, '操作の識別子が不正です'),
  company: line('会社名・団体名', 100),
  name: line('お名前', 80),
  email: z.email(rule('email_format')).max(254),
  message: z
    .string()
    .trim()
    .min(1, '相談の内容を入力してください')
    .max(4_000, '相談の内容は4,000文字以内で入力してください')
    .regex(/^(?:[\n\r\t]|\P{Cc})*$/u, '相談の内容に制御文字は使えません'),
});

/** A tag or a comment. An address in angle brackets, as in a mail signature, is neither */
const HTML = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>|<!--/i;

const filled = (raw: unknown, key: string) =>
  !!raw && typeof raw === 'object' && !!(raw as Record<string, unknown>)[key];

/** Store an inquiry and tell the operators. The answer is the same for an accepted, a repeated and a robot's request */
export async function receiveInquiry(
  db: Database,
  raw: unknown,
  opts: { locale: UiLocale; now?: Date },
): Promise<{ received: true }> {
  // Only a program fills a field that nobody can see
  if (filled(raw, HONEYPOT)) {
    log.info('sales.inquiry_honeypot');
    return { received: true };
  }
  const input = InquiryInput.parse(raw);
  if ([input.company, input.name, input.message].some((text) => HTML.test(text)))
    throw new AppError(
      400,
      'inquiry_html',
      'HTMLのタグは送信できません。タグを取り除いて、もう一度送信してください',
    );
  const now = opts.now ?? new Date();
  const purgeAfter = new Date(
    now.getTime() + getConfig().SALES_INQUIRY_RETENTION_DAYS * 86_400_000,
  );
  await withSystem(db, async (tx) => {
    const [inquiry] = await tx
      .insert(salesInquiries)
      .values({ ...input, locale: opts.locale, purgeAfter })
      .onConflictDoNothing({ target: salesInquiries.requestId })
      .returning({ id: salesInquiries.id });
    if (!inquiry) return;
    await enqueueJob(tx, {
      type: SALES_PURGE_JOB,
      idempotencyKey: `sales-purge:${inquiry.id}`,
      runAt: purgeAfter,
      maxAttempts: 5,
    });
    const link = `${getConfig().APP_BASE_URL.replace(/\/$/, '')}/ops/inquiries?inquiry=${inquiry.id}`;
    const notified = await notifyOperators(
      tx,
      'sales.inquiry',
      'Enterpriseの相談が届きました',
      `内容は運営の画面で確認してください：${link}`,
    );
    log.info('sales.inquiry_received', { inquiryId: inquiry.id });
    if (!notified) log.error('sales.inquiry_no_operator', { inquiryId: inquiry.id });
  });
  return { received: true };
}

// ---------------------------------------------------------------------------
// Operators
// ---------------------------------------------------------------------------

const Status = z.enum(salesInquiryStatus.enumValues);

export async function opsListInquiries(op: OperatorContext, statusRaw: unknown) {
  const status = z
    .enum([...salesInquiryStatus.enumValues, 'all'])
    .catch('new')
    .parse(statusRaw);
  return withSystem(op.db, async (tx) => {
    // Past its date an inquiry is gone, also if the job that deletes it is late
    const kept = gt(salesInquiries.purgeAfter, sql`now()`);
    const rows = await tx
      .select({ i: salesInquiries, handledByName: users.displayName })
      .from(salesInquiries)
      .leftJoin(users, eq(users.id, salesInquiries.handledBy))
      .where(status === 'all' ? kept : sql`${kept} and ${eq(salesInquiries.status, status)}`)
      .orderBy(desc(salesInquiries.createdAt))
      .limit(200);
    const counts = await tx
      .select({ status: salesInquiries.status, n: sql<number>`count(*)::int` })
      .from(salesInquiries)
      .where(kept)
      .groupBy(salesInquiries.status);
    return {
      inquiries: rows.map(({ i, handledByName }) => ({
        id: i.id,
        company: i.company,
        name: i.name,
        email: i.email,
        message: i.message,
        locale: i.locale,
        status: i.status,
        handledByName,
        createdAt: i.createdAt,
        purgeAfter: i.purgeAfter,
      })),
      counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>,
    };
  });
}

const inquiryId = (raw: string) => {
  if (!z.uuid().safeParse(raw).success) throw notFound('相談');
  return eq(salesInquiries.id, raw);
};

export async function opsSetInquiryStatus(op: OperatorContext, id: string, raw: unknown) {
  const { status } = z.object({ status: Status }).parse(raw);
  const [row] = await withSystem(op.db, (tx) =>
    tx
      .update(salesInquiries)
      .set({ status, handledBy: op.user.id, updatedAt: new Date() })
      .where(inquiryId(id))
      .returning({ id: salesInquiries.id }),
  );
  if (!row) throw notFound('相談');
  return { ok: true };
}

/** Before its date: junk, or a person who asks for the deletion of what they sent */
export async function opsDeleteInquiry(op: OperatorContext, id: string) {
  await withSystem(op.db, (tx) => tx.delete(salesInquiries).where(inquiryId(id)));
  log.info('sales.inquiry_deleted', { inquiryId: id, operatorId: op.user.id });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

export const SALES_PURGE_JOB = 'sales.purge';

/** Every inquiry has a job at its date. Each run deletes all that are due, so a failed run is caught up by the next */
export const salesPurgeHandler: JobHandler = {
  type: SALES_PURGE_JOB,
  async run({ db }) {
    const deleted = await withSystem(db, (tx) =>
      tx
        .delete(salesInquiries)
        .where(lte(salesInquiries.purgeAfter, sql`now()`))
        .returning({ id: salesInquiries.id }),
    );
    return { deleted: deleted.length };
  },
};
