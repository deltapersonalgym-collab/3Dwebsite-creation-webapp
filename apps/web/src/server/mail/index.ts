import { and, eq, gt, ne } from 'drizzle-orm';
import nodemailer from 'nodemailer';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import { emailOutbox, type Job } from '../db/schema';
import type { Tx } from '../db/tenant';
import { enqueueJob, retryDelayMs } from '../jobs/queue';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';

export interface MailMessage {
  /** The same for every attempt, so that mail programs know the second copy of a mail whose answer got lost */
  id?: string;
  to: string;
  subject: string;
  text: string;
  /** Where an answer goes, if not to the sender */
  replyTo?: string | null;
}

export interface MailDriver {
  readonly simulated: boolean;
  send(msg: MailMessage): Promise<void>;
  /** Connects and logs in without sending anything */
  check?(): Promise<void>;
}

/** 送信せず記録だけ行う（開発・試験用）。本番では設定検査で拒否される。 */
export const logDriver: MailDriver = {
  simulated: true,
  async send(msg) {
    log.info('mail (log driver, not sent)', { to: masked(msg.to), subject: msg.subject });
    log.debug('mail body', { text: msg.text });
  },
};

export function smtpDriver(url: string, from: string, requireTLS = false): MailDriver {
  const transport = nodemailer.createTransport({
    url,
    // Links for a new password and the password of the mail account must not travel in the clear because somebody on
    // the way hides STARTTLS. What the URL says wins: `?requireTLS=false` is for a relay inside the own network.
    requireTLS,
    // A server that does not answer is tried again later. The defaults (up to ten minutes) outlast the job
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    // The mails are plain text written here: nothing in them may name a file or an address to load
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const domain = /@([^\s>]+)/.exec(from)?.[1];
  return {
    simulated: false,
    async send(msg) {
      await transport.sendMail({
        ...(msg.id && domain ? { messageId: `<${msg.id}@${domain}>` } : {}),
        from,
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
        ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
      });
    },
    async check() {
      await transport.verify();
    },
  };
}

let driver: MailDriver | undefined;
/** 試験用：送信の方法を差し替える（null で設定に従う） */
export function setMailDriverForTests(d: MailDriver | null) {
  driver = d ?? undefined;
}
export function getMailDriver(): MailDriver {
  if (!driver) {
    const c = getConfig();
    driver =
      c.MAIL_DRIVER === 'smtp' && c.SMTP_URL
        ? smtpDriver(c.SMTP_URL, c.MAIL_FROM, c.APP_ENV === 'production')
        : logDriver;
  }
  return driver;
}

/** The addresses in a text, but enough of them to find the mail that somebody asks about: `t…@example.co.jp` */
export const masked = (text: string) => text.replace(/([^\s<>"'(:,;@])[^\s<>"'(:,;@]*@/g, '$1…@');

export const MAIL_JOB = 'email.send';
export const mailJobKey = (outboxId: string) => `email:${outboxId}`;
/**
 * About a day: after the first eight minutes there is one attempt every five minutes (`retryDelayMs`). That is longer
 * than most outages, and than it takes until the daily limit of a mail service starts again.
 */
export const MAIL_ATTEMPTS = 300;

export interface DeliveryRef {
  orgId: string;
  id: string;
}
/** Looks right before a mail goes out whether it may. Returns why not, and has put things in order then */
export type MailCheck = (
  db: Database,
  outboxId: string,
  about: DeliveryRef,
) => Promise<string | null>;

/**
 * 送信メールを登録し、送信ジョブを積む。呼び出し元のトランザクション内で登録するため、
 * 処理が取り消されたときはメールも送られない。
 */
export async function queueEmail(
  tx: Tx | Database,
  msg: Omit<MailMessage, 'id'> & {
    kind: string;
    /** When the link or the code in it runs out. It is not sent after that */
    until?: Date;
    /** What it is about, if that can change while the mail waits: the delivery of a form message */
    delivery?: DeliveryRef;
  },
): Promise<string> {
  const [row] = await tx
    .insert(emailOutbox)
    .values({
      toAddress: msg.to,
      replyTo: msg.replyTo ?? null,
      subject: msg.subject,
      bodyText: msg.text,
      kind: msg.kind,
    })
    .returning({ id: emailOutbox.id });
  await enqueueJob(tx, {
    type: MAIL_JOB,
    payload: {
      outboxId: row!.id,
      ...(msg.until ? { until: msg.until.toISOString() } : {}),
      ...(msg.delivery ? { delivery: msg.delivery } : {}),
    },
    idempotencyKey: mailJobKey(row!.id),
    maxAttempts: MAIL_ATTEMPTS,
    // Behind other work: when the mail service does not answer, every attempt takes seconds, and hundreds may be due
    priority: 110,
  });
  return row!.id;
}

/** Whether the link or the code in a mail has run out, from the payload of its job */
export const isExpired = (until: unknown): boolean =>
  typeof until === 'string' && Date.parse(until) <= Date.now();

/**
 * What a mail server refuses for good (5xx). The recipient: there is no such address. 5.7.x is not about the address but
 * about what we may do ("Relay access denied"), which can be put right.
 * The mail: its text, its size, its sender. That can also be the service refusing everything, see `takesOthers`. The
 * login and the connection are never about one mail, and neither is 5.4.x (network, limits of the day).
 */
function whatIsRefused(err: unknown): 'recipient' | 'mail' | null {
  const { command, responseCode, response } = (err ?? {}) as {
    command?: string;
    responseCode?: number;
    response?: string;
  };
  if ((responseCode ?? 0) < 500) return null;
  const answer = String(response);
  if (command === 'RCPT TO' && !/\b5\.7\.\d/.test(answer)) return 'recipient';
  const aboutMail = ['MAIL FROM', 'RCPT TO', 'DATA'].includes(command ?? '');
  return aboutMail && !/\b5\.4\.\d/.test(answer) ? 'mail' : null;
}

/** Taken by a mail service. What the log driver "sends" proves nothing */
export const wentOut = and(eq(emailOutbox.status, 'sent'), eq(emailOutbox.simulated, false));

/** So many refusals before a mail is given up that others get past */
const REFUSALS = 5;
/** The mail is refused, and nobody knows yet whether it is the mail or the service */
const UNCLEAR = 'mail_5xx';

/**
 * Whether the service took another mail after it had refused this one the last time. What went out before that says
 * nothing: when a service is back, the mails that have waited can use up its limit of the day.
 */
async function takesOthers(db: Database, job: Job): Promise<boolean> {
  if ((job.lastError as { code?: string } | null)?.code !== UNCLEAR) return false;
  const refusedAt = new Date(job.runAt.getTime() - retryDelayMs(job.attempts - 1));
  const [other] = await db
    .select({ id: emailOutbox.id })
    .from(emailOutbox)
    .where(and(gt(emailOutbox.sentAt, refusedAt), wentOut))
    .limit(1);
  return !!other;
}

/** @param opts.withhold Handed in where the jobs are put together, because the forms use this file themselves */
export const createEmailSendHandler = (opts: { withhold?: MailCheck } = {}): JobHandler => ({
  type: MAIL_JOB,
  async run({ db, job }) {
    const outboxId = String(job.payload.outboxId);
    const [mail] = await db.select().from(emailOutbox).where(eq(emailOutbox.id, outboxId));
    if (!mail) return { skipped: 'not_found' };
    if (mail.status === 'sent') return { skipped: 'already_sent' };
    const note = (values: Partial<typeof emailOutbox.$inferInsert>) =>
      db
        .update(emailOutbox)
        .set(values)
        .where(and(eq(emailOutbox.id, outboxId), ne(emailOutbox.status, 'sent')));

    const about = job.payload.delivery as DeliveryRef | undefined;
    const held = about && (await opts.withhold?.(db, outboxId, about));
    if (held) return { held };
    if (isExpired(job.payload.until)) {
      const why = '送る前に、リンクや確認コードの期限が切れました';
      await note({ status: 'failed', error: mail.error ? `${why}（${mail.error}）` : why });
      throw new JobError(why, 'mail_expired', false);
    }
    // Noted before the last attempt: nobody comes back to a mail whose job runs out of time in the middle of it
    if (job.attempts >= job.maxAttempts) await note({ status: 'failed' });

    const d = getMailDriver();
    try {
      await d.send({
        id: outboxId,
        to: mail.toAddress,
        subject: mail.subject,
        text: mail.bodyText,
        replyTo: mail.replyTo,
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const what = whatIsRefused(err);
      const refused = what === 'recipient';
      const rejected = what === 'mail' && job.attempts >= REFUSALS && (await takesOthers(db, job));
      await note({ error, refused, ...(refused || rejected ? { status: 'failed' as const } : {}) });
      // The server repeats the address. What is thrown goes to the log, to the alert and into the table of the jobs
      const failed = (code: string, again: boolean) => new JobError(masked(error), code, again);
      // Who goes on writing to addresses that do not exist is soon taken for a sender of spam
      if (refused) throw failed('mail_refused', false);
      if (rejected) throw failed('mail_rejected', false);
      throw failed(what ? UNCLEAR : 'unexpected', true);
    }
    await note({
      status: 'sent',
      simulated: d.simulated,
      sentAt: new Date(),
      error: null,
      refused: false,
    });
    return { sent: true, simulated: d.simulated };
  },
});
