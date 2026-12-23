import { eq } from 'drizzle-orm';
import nodemailer from 'nodemailer';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import { emailOutbox } from '../db/schema';
import type { Tx } from '../db/tenant';
import { enqueueJob } from '../jobs/queue';
import type { JobHandler } from '../jobs/worker';
import { log } from '../log';

export interface MailMessage {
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
    log.info('mail (log driver, not sent)', { to: msg.to, subject: msg.subject });
    log.debug('mail body', { text: msg.text });
  },
};

export function smtpDriver(url: string, from: string, requireTLS = false): MailDriver {
  const transport = nodemailer.createTransport({
    url,
    // Links for a new password and the password of the mail account must not travel in the clear because somebody on
    // the way hides STARTTLS. What the URL says wins: `?requireTLS=false` is for a relay inside the own network.
    requireTLS,
    // A server that does not answer is tried again later. The defaults (up to two minutes) outlast the job
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    // The mails are plain text written here: nothing in them may name a file or an address to load
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    simulated: false,
    async send(msg) {
      await transport.sendMail({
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

/**
 * 送信メールを登録し、送信ジョブを積む。呼び出し元のトランザクション内で登録するため、
 * 処理が取り消されたときはメールも送られない。
 */
export async function queueEmail(
  tx: Tx | Database,
  msg: MailMessage & { kind: string },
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
    type: 'email.send',
    payload: { outboxId: row!.id },
    idempotencyKey: `email:${row!.id}`,
    maxAttempts: 5,
  });
  return row!.id;
}

/** Refused for good (5xx), and because of the address, not because of the sender or the text */
function refusesRecipient(err: unknown): boolean {
  const { command, responseCode } = (err ?? {}) as { command?: string; responseCode?: number };
  return command === 'RCPT TO' && (responseCode ?? 0) >= 500;
}

export const emailSendHandler: JobHandler = {
  type: 'email.send',
  async run({ db, job }) {
    const outboxId = String(job.payload.outboxId);
    const [mail] = await db.select().from(emailOutbox).where(eq(emailOutbox.id, outboxId));
    if (!mail) return { skipped: 'not_found' };
    if (mail.status === 'sent') return { skipped: 'already_sent' };
    const d = getMailDriver();
    try {
      await d.send({
        to: mail.toAddress,
        subject: mail.subject,
        text: mail.bodyText,
        replyTo: mail.replyTo,
      });
    } catch (err) {
      // 最後の試行で失敗したら「失敗」にする（送信待ちのまま残すと、届いたか分からない）
      const final = job.attempts >= job.maxAttempts;
      await db
        .update(emailOutbox)
        .set({
          error: err instanceof Error ? err.message : String(err),
          refused: refusesRecipient(err),
          ...(final ? { status: 'failed' as const } : {}),
        })
        .where(eq(emailOutbox.id, outboxId));
      throw err;
    }
    await db
      .update(emailOutbox)
      .set({
        status: 'sent',
        simulated: d.simulated,
        sentAt: new Date(),
        error: null,
        refused: false,
      })
      .where(eq(emailOutbox.id, outboxId));
    return { sent: true, simulated: d.simulated };
  },
};
