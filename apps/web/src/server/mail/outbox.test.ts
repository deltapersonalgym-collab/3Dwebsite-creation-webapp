/**
 * The mail service is down for hours, or its daily limit is used up: mail waits instead of getting lost, a link that has
 * run out is not sent any more, and what was given up can be sent again. Sending again acts on all mail there is, so
 * these tests have a database of their own.
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ownDb } from '../../../test/db';
import { createOwner, uniqueEmail } from '../../../test/factories';
import { MailServer } from '../../../test/mail-server';
import { runAdminCommand } from '../admin';
import {
  auditEvents,
  authTokens,
  emailOutbox,
  formDeliveries,
  formSubmissions,
  invitations,
  jobs,
  previewShareCodes,
} from '../db/schema';
import { withSystem } from '../db/tenant';
import { retryDelayMs } from '../jobs/queue';
import { JobWorker } from '../jobs/worker';
import { log } from '../log';
import { requestPasswordReset, resendEmailVerification } from '../services/accounts';
import { inviteMember } from '../services/members';
import { createShare, requestShareCode } from '../services/shares';
import { createSite } from '../services/sites';
import {
  createEmailSendHandler,
  queueEmail,
  setMailDriverForTests,
  smtpDriver,
  type MailMessage,
} from './index';
import { alertOnJobFailure, alertOnJobRetry } from '../ops/alerts';
import { sendAgain, stuckMail, unsentMail } from './outbox';

const { db, close } = await ownDb();
afterAll(close);
beforeEach(async () => {
  await db.delete(emailOutbox);
  await db.delete(jobs);
});
afterEach(() => {
  vi.restoreAllMocks();
  setMailDriverForTests(null);
});

const HOUR = 3_600_000;
const inHours = (n: number) => new Date(Date.now() + n * HOUR);

const queue = (values: { kind?: string; to?: string; until?: Date } = {}) =>
  queueEmail(db, { to: uniqueEmail(), subject: 'Subject', text: 'Text', kind: 'test', ...values });
const mailRow = async (id: string) =>
  (await db.select().from(emailOutbox).where(eq(emailOutbox.id, id)))[0]!;
const itsJob = (id: string) =>
  and(eq(jobs.type, 'email.send'), eq(jobs.idempotencyKey, `email:${id}`));
const jobRow = async (id: string) => (await db.select().from(jobs).where(itsJob(id)))[0]!;

/** The worker takes every mail that is due */
async function work(onJobFailed?: typeof alertOnJobFailure) {
  const worker = new JobWorker({
    db,
    handlers: [createEmailSendHandler()],
    onJobFailed: onJobFailed && ((job, failure) => onJobFailed(db, job, failure)),
  });
  while (await worker.runOnce());
}
/** The time until the attempt with this number has passed */
const upTo = (id: string, attempt: number) =>
  db
    .update(jobs)
    .set({ attempts: attempt - 1, runAt: new Date() })
    .where(itsJob(id));

/** What the mail server answers. `sent` is what it took */
function server(answer?: () => unknown) {
  const sent: MailMessage[] = [];
  setMailDriverForTests({
    simulated: false,
    async send(mail) {
      const err = answer?.();
      if (err) throw err;
      sent.push(mail);
    },
  });
  return sent;
}
const down = () => new Error('connect ECONNREFUSED 192.0.2.25:587');
/** As the library reports it when the server does not take the only recipient */
const refusal = (response: string) => () =>
  Object.assign(new Error(`Can't send mail - all recipients were rejected: ${response}`), {
    command: 'RCPT TO',
    responseCode: Number(response.slice(0, 3)),
    response,
  });

async function givenUp(values: Parameters<typeof queue>[0] = {}, answer: () => unknown = down) {
  const id = await queue(values);
  await upTo(id, 300);
  server(answer);
  await work();
  expect((await mailRow(id)).status).toBe('failed');
  return id;
}

describe('sending mail while the mail service is down', () => {
  it('goes on for a day, which is longer than a daily limit lasts', async () => {
    const { maxAttempts } = await jobRow(await queue());
    let ms = 0;
    for (let n = 1; n < maxAttempts; n++) ms += retryDelayMs(n);
    expect(ms).toBeGreaterThan(24 * HOUR);
    expect(ms).toBeLessThan(26 * HOUR);
  });

  it('lets the mail wait, and sends it as soon as the service is back', async () => {
    const id = await queue();
    server(down);
    for (const attempt of [1, 5, 299]) {
      await upTo(id, attempt);
      await work();
      expect(await mailRow(id)).toMatchObject({ status: 'pending', error: down().message });
      expect(await jobRow(id)).toMatchObject({ status: 'queued', attempts: attempt });
    }
    const sent = server();
    await upTo(id, 300);
    await work();
    expect(sent).toMatchObject([{ id, subject: 'Subject', text: 'Text' }]);
    expect(await mailRow(id)).toMatchObject({ status: 'sent', error: null });
  });

  it('gives up after the last attempt, even if the time runs out in the middle of it', async () => {
    const lost = await givenUp();
    expect(await mailRow(lost)).toMatchObject({ error: down().message, refused: false });
    expect((await jobRow(lost)).status).toBe('failed');

    const id = await queue();
    await upTo(id, 300);
    let answer = () => {};
    setMailDriverForTests({
      simulated: false,
      send: () => new Promise<void>((resolve) => (answer = resolve)),
    });
    // The worker does not wait for longer than this, and never comes back to the mail
    await db.update(jobs).set({ timeoutMs: 50 }).where(itsJob(id));
    await work();
    expect((await jobRow(id)).status).toBe('failed');
    expect((await mailRow(id)).status).toBe('failed');
    // The server took the mail after all
    answer();
    await expect.poll(async () => (await mailRow(id)).status).toBe('sent');
  });

  it('ends at once when the server does not know the address, because asking again harms the sender', async () => {
    const id = await queue();
    server(refusal('550 5.1.1 <nobody@example.test>: Recipient address rejected: User unknown'));
    await work();
    expect(await mailRow(id)).toMatchObject({
      status: 'failed',
      refused: true,
      error: expect.stringContaining('User unknown'),
    });
    expect(await jobRow(id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      lastError: { code: 'mail_refused' },
    });
  });

  it.each([
    '554 5.7.1 <owner@example.test>: Relay access denied',
    '450 4.2.1 <owner@example.test>: Try again later',
  ])('goes on when the server refuses us and not the address: %s', async (response) => {
    const id = await queue();
    server(refusal(response));
    await work();
    expect(await mailRow(id)).toMatchObject({ status: 'pending', refused: false });
    expect((await jobRow(id)).status).toBe('queued');
  });

  it('leaves no address in the log or in the alert, but says at which mail service it was', async () => {
    const lines = [vi.spyOn(log, 'warn'), vi.spyOn(log, 'error')];
    const failed = async (response: string) => {
      const id = await queue({ to: 'nobody.at.all@example.test' });
      server(refusal(response));
      await work(alertOnJobFailure);
      return { id, job: await jobRow(id) };
    };
    const tried = [
      await failed('550 5.1.1 <nobody.at.all@example.test>: User unknown'),
      await failed('450 4.2.1 <nobody.at.all@example.test>: Try again later'),
      await failed('554 5.7.1 <nobody.at.all@example.test>: Relay access denied'),
    ];
    const [alert] = await db.select().from(jobs).where(eq(jobs.type, 'ops.alert'));
    const written = [
      ...lines.flatMap((l) => l.mock.calls.map((c) => JSON.stringify(c))),
      String(alert!.payload.text),
      ...tried.map(({ job }) => JSON.stringify(job.lastError)),
    ];
    expect(written).toHaveLength(8);
    for (const text of written) expect(text).not.toContain('nobody.at.all');
    expect(String(alert!.payload.text)).toContain('<n…@example.test>: User unknown');
    // What the operator reads about one mail comes from the mail, which goes with it
    expect((await mailRow(tried[0]!.id)).error).toContain('<nobody.at.all@example.test>');
  });

  it('does not hold up other work: whatever is due goes before mail', async () => {
    await queue();
    const [other] = await db.insert(jobs).values({ type: 'system.ping' }).returning();
    const order: string[] = [];
    const handler = (type: string) => ({ type, run: async () => void order.push(type) });
    const worker = new JobWorker({ db, handlers: [handler('email.send'), handler('system.ping')] });
    await worker.runOnce();
    expect(order).toEqual([other!.type]);
  });
});

describe('a mail that the service does not take, while it takes others', () => {
  /** As the library reports what the server answers to a command */
  const answerTo = (command: string, response: string) => () =>
    Object.assign(new Error(`Message failed: ${response}`), {
      command,
      responseCode: Number(response.slice(0, 3)),
      response,
    });
  const spam = answerTo('DATA', '554 5.7.1 Message rejected as spam');
  const attempt = async (id: string, n: number, answer: () => unknown) => {
    server(answer);
    await upTo(id, n);
    await work();
    return { status: (await mailRow(id)).status, code: (await jobRow(id)).lastError?.code };
  };
  /** Another mail goes out now */
  const another = async () => {
    const id = await queue();
    const sent = server();
    await db
      .update(jobs)
      .set({ runAt: new Date(0) })
      .where(itsJob(id));
    const worker = new JobWorker({ db, handlers: [createEmailSendHandler()] });
    await worker.runOnce();
    expect(sent.map((m) => m.id)).toEqual([id]);
  };
  const waits = { status: 'pending', code: 'mail_5xx' };

  it('ends after five attempts, as itself and not as an outage', async () => {
    const id = await queue();
    for (const n of [1, 2, 3, 4]) {
      expect(await attempt(id, n, spam)).toEqual(waits);
      await another();
    }
    expect(await attempt(id, 5, spam)).toEqual({ status: 'failed', code: 'mail_rejected' });
    expect(await mailRow(id)).toMatchObject({
      // That is about the address, and customers are told so
      refused: false,
      error: expect.stringContaining('rejected as spam'),
    });
    expect((await jobRow(id)).attempts).toBe(5);
    expect(await sendAgain(db, 'all')).toEqual({ [id]: 'rejected' });
    // Somebody has put it right. It gets five attempts again
    expect(await sendAgain(db, id)).toEqual({ [id]: 'queued' });
    expect(await attempt(id, 1, spam)).toEqual(waits);
  });

  it('goes on waiting as long as nothing goes out at all, because that is the service', async () => {
    const before = await queue();
    server();
    await work();
    await db
      .update(emailOutbox)
      .set({ sentAt: inHours(-1) })
      .where(eq(emailOutbox.id, before));
    const id = await queue();
    const limit = answerTo('MAIL FROM', '550 Daily sending limit exceeded');
    for (const n of [1, 5, 6, 299]) expect(await attempt(id, n, limit)).toEqual(waits);
    // Given up after a day, and sent again with all the others
    expect((await attempt(id, 300, limit)).status).toBe('failed');
    expect(await sendAgain(db, 'all')).toEqual({ [id]: 'queued' });
  });

  it('is not judged by what went out before it was refused', async () => {
    // The first outage is over, others go out, and their number uses up the limit of the day
    const id = await queue();
    await attempt(id, 20, down);
    await another();
    const limit = answerTo('DATA', '550 Daily sending limit exceeded');
    expect(await attempt(id, 21, limit)).toEqual(waits);
    await db
      .update(emailOutbox)
      .set({ sentAt: inHours(-1) })
      .where(eq(emailOutbox.status, 'sent'));
    expect(await attempt(id, 22, limit)).toEqual(waits);
  });

  it.each([
    ['the login', 'AUTH PLAIN', '535 5.7.8 Authentication failed'],
    ['the connection', 'CONN', '554 Too many connections'],
    ['a limit', 'DATA', '550 5.4.5 Daily user sending limit exceeded'],
  ])('goes on waiting when the answer is about %s', async (_, command, response) => {
    const id = await queue();
    const answer = answerTo(command, response);
    await attempt(id, 5, answer);
    await another();
    expect((await attempt(id, 6, answer)).status).toBe('pending');
  });

  it('is recognised by what a mail server really answers', async () => {
    const mail = new MailServer({ refuseText: /^Subject: Offer/m });
    setMailDriverForTests(smtpDriver(await mail.listen(), 'voxigon <no-reply@example.test>'));
    try {
      const id = await queueEmail(db, {
        ...{ to: uniqueEmail(), text: '-', kind: 'test' },
        subject: 'Offer',
      });
      for (const n of [4, 5]) {
        await upTo(id, n);
        await queue();
        await work();
      }
      expect(await mailRow(id)).toMatchObject({
        status: 'failed',
        error: expect.stringContaining('554 5.7.1 Message rejected as spam'),
      });
      expect((await jobRow(id)).lastError?.code).toBe('mail_rejected');
      expect(mail.messages).toHaveLength(2);
    } finally {
      await mail.close();
    }
  });
});

describe('a mail whose link runs out', () => {
  it('is sent as long as the link works, and not after that', async () => {
    const good = await queue({ until: inHours(1) });
    const late = await queue({ until: inHours(-1) });
    await db.update(emailOutbox).set({ error: down().message }).where(eq(emailOutbox.id, late));
    const sent = server();
    await work();
    expect(sent.map((m) => m.id)).toEqual([good]);
    const row = await mailRow(late);
    expect(row).toMatchObject({ status: 'failed', refused: false, sentAt: null });
    // Why it is not sent, and why it had to wait
    expect(row.error).toContain('期限');
    expect(row.error).toContain(down().message);
    expect(await jobRow(late)).toMatchObject({
      status: 'failed',
      lastError: { code: 'mail_expired' },
    });
  });

  it('says until when it is any good: passwords, addresses, invitations and codes', async () => {
    const untilOf = async (to: string, kind: string) => {
      const [mail] = await db
        .select()
        .from(emailOutbox)
        .where(and(eq(emailOutbox.toAddress, to), eq(emailOutbox.kind, kind)))
        .orderBy(desc(emailOutbox.createdAt))
        .limit(1);
      return new Date(String((await jobRow(mail!.id)).payload.until));
    };
    const tokenEnd = async (userId: string, kind: 'password_reset' | 'email_verify') => {
      const [token] = await db
        .select()
        .from(authTokens)
        .where(and(eq(authTokens.userId, userId), eq(authTokens.kind, kind)))
        .orderBy(desc(authTokens.expiresAt))
        .limit(1);
      return token!.expiresAt;
    };

    const { ctx, user } = await createOwner(db, { verified: false });
    expect(await untilOf(user.email, 'email_verify')).toEqual(
      await tokenEnd(user.id, 'email_verify'),
    );
    await resendEmailVerification(db, user.id);
    expect(await untilOf(user.email, 'email_verify')).toEqual(
      await tokenEnd(user.id, 'email_verify'),
    );
    await requestPasswordReset(db, user.email);
    expect(await untilOf(user.email, 'password_reset')).toEqual(
      await tokenEnd(user.id, 'password_reset'),
    );

    const guest = uniqueEmail('guest');
    const { invitation } = await inviteMember(ctx, { email: guest, role: 'editor' });
    const [invited] = await withSystem(db, (tx) =>
      tx.select().from(invitations).where(eq(invitations.id, invitation.id)),
    );
    expect(await untilOf(guest, 'invitation')).toEqual(invited!.expiresAt);

    const { site } = await createSite(ctx, { name: 'Kiln' });
    const share = await createShare(ctx, site.id, { label: 'Review', emails: [guest] });
    await requestShareCode(db, share.url.split('/').at(-1)!, { email: guest });
    const [code] = await withSystem(db, (tx) =>
      tx.select().from(previewShareCodes).where(eq(previewShareCodes.email, guest)),
    );
    expect(await untilOf(guest, 'share_code')).toEqual(code!.expiresAt);
  });
});

describe('mail that has not gone out', () => {
  it('is sent again when somebody asks for it, with all its attempts', async () => {
    const id = await givenUp({ until: inHours(1) });
    expect(await sendAgain(db, id)).toEqual({ [id]: 'queued' });
    expect(await mailRow(id)).toMatchObject({ status: 'pending', error: null, refused: false });
    expect(await jobRow(id)).toMatchObject({
      status: 'queued',
      attempts: 0,
      finishedAt: null,
      lastError: null,
    });
    const [audit] = await withSystem(db, (tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.targetId, id)),
    );
    expect(audit).toMatchObject({
      orgId: null,
      actorUserId: null,
      action: 'platform.mail_retry',
      data: { via: 'admin-cli', mails: 1 },
    });

    const sent = server();
    await work();
    expect(sent).toHaveLength(1);
    // Nothing is sent twice
    expect(await sendAgain(db, id)).toEqual({ [id]: 'sent' });
    expect(await sendAgain(db, 'all')).toEqual({});
  });

  it('is left alone when it cannot arrive or is not wanted any more', async () => {
    const refused = await givenUp({}, refusal('550 5.1.1 User unknown'));
    const expired = await givenUp({ until: inHours(-1) });
    // The customer sent this one again from the inbox, or deleted the message
    const replaced = await givenUp({ kind: 'form_notify' });
    const wanted = await givenUp();
    const waiting = await queue();
    // Its record is gone, and with it the end of its link
    const forgotten = await givenUp();
    await db.delete(jobs).where(itsJob(forgotten));

    expect(await sendAgain(db, waiting)).toEqual({ [waiting]: 'waiting' });
    for (const id of [expired, replaced, forgotten]) {
      const state = id === expired ? 'expired' : 'replaced';
      expect(await sendAgain(db, id)).toEqual({ [id]: state });
    }
    for (const id of [randomUUID(), 'not-an-id', '']) expect(await sendAgain(db, id)).toEqual({});

    expect(await sendAgain(db, 'all')).toEqual({
      [refused]: 'refused',
      [expired]: 'expired',
      [replaced]: 'replaced',
      [wanted]: 'queued',
      [forgotten]: 'replaced',
    });
    for (const id of [refused, expired, replaced, forgotten])
      expect((await mailRow(id)).status).toBe('failed');
    // Who names a mail knows that the address is right
    expect(await sendAgain(db, refused)).toEqual({ [refused]: 'queued' });
  });

  it('includes the messages of forms that still wait for their mail', async () => {
    const { ctx } = await createOwner(db);
    const { site } = await createSite(ctx, { name: 'Kiln' });
    const id = await givenUp({ kind: 'form_notify' });
    const about = { orgId: ctx.orgId, siteId: site.id };
    await withSystem(db, async (tx) => {
      const [message] = await tx
        .insert(formSubmissions)
        .values({
          ...about,
          sectionId: 'sec_form000001',
          pageSlug: '',
          purpose: 'inquiry',
          formHeading: 'Contact',
          fields: [],
          dedupeKey: randomUUID(),
        })
        .returning();
      await tx.insert(formDeliveries).values({
        ...about,
        submissionId: message!.id,
        channel: 'notify_email',
        target: 'owner@example.test',
        status: 'sent',
        outboxId: id,
      });
    });
    expect(await sendAgain(db, 'all')).toEqual({ [id]: 'queued' });
  });

  it('counts as stuck after a quarter of an hour', async () => {
    const stuck = () => withSystem(db, stuckMail);
    const ids = [await queue(), await queue(), await queue()];
    expect(await stuck()).toBeNull();
    const since = inHours(-3);
    await db.update(jobs).set({ createdAt: since }).where(itsJob(ids[0]!));
    await db
      .update(jobs)
      .set({ createdAt: inHours(-0.3) })
      .where(itsJob(ids[1]!));
    expect(await stuck()).toEqual({ waiting: 2, since, down: true });
    server();
    await work();
    expect(await stuck()).toBeNull();
  });

  it('is an outage only if nothing has gone out since one of them came', async () => {
    const stuck = () => withSystem(db, stuckMail);
    const came = (id: string, hours: number) =>
      db
        .update(jobs)
        .set({ createdAt: inHours(hours) })
        .where(itsJob(id));
    const sent = await queue();
    server();
    await work();
    const wentOut = (hours: number) =>
      db
        .update(emailOutbox)
        .set({ sentAt: inHours(hours) })
        .where(eq(emailOutbox.id, sent));

    const old = await queue();
    await came(old, -3);
    await wentOut(-4);
    expect(await stuck()).toMatchObject({ waiting: 1, down: true });
    await wentOut(-2);
    expect(await stuck()).toMatchObject({ waiting: 1, down: false });
    // On a test server nothing really goes out
    await db.update(emailOutbox).set({ simulated: true }).where(eq(emailOutbox.id, sent));
    expect(await stuck()).toMatchObject({ waiting: 1, down: true });
    await db.update(emailOutbox).set({ simulated: false }).where(eq(emailOutbox.id, sent));
    // Then the service goes down. The one that has waited since before that must not hide it
    await came(await queue(), -1);
    expect(await stuck()).toMatchObject({ waiting: 2, down: true });
  });

  it('is announced as an outage, or as single mails', async () => {
    const id = await queue();
    await db
      .update(jobs)
      .set({ createdAt: inHours(-1), attempts: 20 })
      .where(itsJob(id));
    const failure = { code: 'mail_5xx', message: '554 Message rejected', retryable: true };
    const alerts = async () =>
      (await db.select().from(jobs).where(eq(jobs.type, 'ops.alert')).orderBy(jobs.createdAt)).map(
        (a) => a.payload as { key: string | null; subject: string; text: string },
      );
    await alertOnJobRetry(db, await jobRow(id), failure);
    expect(await alerts()).toMatchObject([{ key: null, subject: 'メールを送れていません' }]);

    const sent = await queue();
    await db
      .update(emailOutbox)
      .set({ status: 'sent', sentAt: new Date() })
      .where(eq(emailOutbox.id, sent));
    await alertOnJobRetry(db, await jobRow(id), failure);
    const [, single] = await alerts();
    expect(single).toMatchObject({
      key: 'single',
      subject: '一部のメールが受け付けられていません',
    });
    expect(single!.text).toContain('待っているメールが1通');
    expect(single!.text).toContain('mail list');
    expect(single!.text).not.toContain('SMTP_URL');
  });
});

describe('mail list / mail retry', () => {
  const run = (...argv: string[]) => runAdminCommand(db, argv);

  it('shows what waits and what was given up: kind, since when and why, but not the whole address', async () => {
    expect(await run('mail', 'list')).toEqual({
      code: 0,
      message: '待っているメールも、送れなかったメールもありません',
    });
    const to = 'taro.yamada@example.co.jp';
    const wrong = await givenUp({ to, kind: 'share_code' }, refusal(`550 5.1.1 <${to}>: Unknown`));
    const late = await givenUp({ to, kind: 'password_reset', until: inHours(-1) });
    const lost = await givenUp(
      { to, kind: 'other.kind' },
      () => new Error('Greeting\nnever  seen'),
    );
    const waiting = await queue({ to, kind: 'invitation' });
    server(down);
    await work();
    await db
      .update(emailOutbox)
      .set({ createdAt: new Date('2026-12-28T01:32:00Z') })
      .where(eq(emailOutbox.id, waiting));
    server();
    await queue({ to });
    await work();

    const out = await run('mail', 'list');
    expect(out.code).toBe(0);
    const lineOf = (id: string) => out.message.split('\n').find((l) => l.includes(id));
    expect(out.message).toContain('待っているメール：1通、送れなかったメール：3通');
    for (const part of ['待機中', '招待', '2026/12/28 10:32', 't…@example.co.jp', 'ECONNREFUSED'])
      expect(lineOf(waiting)).toContain(part);
    // One line each, whatever the server said
    expect(lineOf(lost)).toContain('Greeting never seen');
    expect(lineOf(lost)).toContain('other.kind');
    expect(lineOf(late)).toMatch(/期限切れ.*パスワードの再設定/);
    expect(lineOf(wrong)).toMatch(/宛先が受け付けない.*確認コード.*<t…@example\.co\.jp>/);
    expect(out.message).not.toContain('taro');
    expect(out.message).toContain('mail retry');
  });

  it('shows the newest, and says how many more there are', async () => {
    for (let i = 0; i < 52; i++) await queue();
    const out = await run('mail', 'list');
    expect(out.message.split('\n').filter((l) => l.includes('  待機中  '))).toHaveLength(50);
    expect(out.message).toContain('ほか 2通');
    expect((await unsentMail(db, 1)).mails).toHaveLength(1);
  });

  it('sends one again, or everything that can still arrive, and says what it left', async () => {
    const lost = await givenUp();
    expect(await run('mail', 'retry', lost)).toMatchObject({
      code: 0,
      message: expect.stringContaining('送信待ちに戻しました'),
    });
    expect(await run('mail', 'retry', lost)).toMatchObject({
      code: 0,
      message: expect.stringContaining('自動で送り直します'),
    });
    server();
    await work();

    const late = await givenUp({ until: inHours(-1) });
    const wrong = await givenUp({}, refusal('550 5.1.1 User unknown'));
    const more = [await givenUp(), await givenUp()];
    const spam = await givenUp();
    await db
      .update(jobs)
      .set({ lastError: { message: '554 Spam', code: 'mail_rejected', retryable: false } })
      .where(itsJob(spam));
    const all = await run('mail', 'retry', 'all');
    expect(all.code).toBe(0);
    for (const part of [
      '2通を送信待ちに戻しました',
      '期限切れ 1通',
      '宛先が受け付けない 1通',
      '内容を断られた 1通',
      '内容を断られたメールは、同じ内容では届きません',
    ])
      expect(all.message).toContain(part);
    expect((await run('mail', 'list')).message).toMatch(new RegExp(`${spam}  内容を断られた`));
    for (const id of more) expect((await mailRow(id)).status).toBe('pending');
    for (const id of [late, wrong, spam]) expect((await mailRow(id)).status).toBe('failed');

    expect(await run('mail', 'retry', late)).toMatchObject({
      code: 1,
      message: expect.stringContaining('期限'),
    });
    for (const id of [wrong, spam]) expect((await run('mail', 'retry', id)).code).toBe(0);
    expect(await run('mail', 'retry', 'all')).toMatchObject({
      code: 0,
      message: expect.stringContaining('送り直せるメールはありません'),
    });
  });

  it('says so when there is no such mail or command', async () => {
    const id = randomUUID();
    expect(await run('mail', 'retry', id)).toEqual({
      code: 1,
      message: `メール ${id} が見つかりません。IDは mail list で確かめられます`,
    });
    for (const wrong of [['mail'], ['mail', 'retry'], ['mail', 'delete', id]])
      expect(await run(...wrong)).toMatchObject({
        code: 2,
        message: expect.stringContaining('mail retry <ID|all>'),
      });
  });
});
