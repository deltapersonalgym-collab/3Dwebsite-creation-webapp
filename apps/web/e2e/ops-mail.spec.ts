import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectAccessible } from './axe';
import {
  adminCli,
  apiSignUp,
  expectNoHorizontalOverflow,
  ownAddress,
  snap,
  uniqueEmail,
  withE2eDb,
} from './helpers';

// The operators learn of trouble by mail. That mail itself does not go out must not depend on a mail

test.use(ownAddress(50, 51));

test('every page of the operators says when mail does not go out, and only to them', async ({
  page,
  browser,
}) => {
  const email = uniqueEmail('operator');
  await apiSignUp(page.request, `運営 ${randomUUID().slice(0, 6)}`, { email, plan: 'free' });
  adminCli(['operator', 'grant', email]);
  const notice = page.getByTestId('mail-notice');
  await page.goto('/ops/customers');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('顧客管理');
  await expect(notice).toHaveCount(0);

  // As an outage leaves it: written an hour ago, and the next attempt is not due yet
  const key = `email:${randomUUID()}`;
  await withE2eDb((c) =>
    c.query(
      `insert into jobs (type, idempotency_key, created_at, run_at)
       values ('email.send', $1, now() - interval '1 hour', now() + interval '1 hour')`,
      [key],
    ),
  );
  try {
    for (const path of ['/ops/support', '/ops/customers']) {
      await page.goto(path);
      await expect(notice).toContainText('メールを送れていません。1通が待っています');
    }
    await expectNoHorizontalOverflow(page);
    await expectAccessible(page);
    await snap(page, 'ops-mail-notice', { mobile: true });

    // Others really go out (the mails of this test server do not): then it is about this one
    await withE2eDb((c) =>
      c.query(
        `insert into email_outbox (to_address, subject, body_text, kind, status, sent_at)
         values ($1, '-', '-', 'test', 'sent', now())`,
        [email],
      ),
    );
    await page.reload();
    await expect(notice).toContainText('一部のメールが受け付けられていません。1通が待っています');
    await expect(notice).toContainText('mail list');
    await expectAccessible(page);
    await snap(page, 'ops-mail-notice-single', { mobile: true });

    const customer = await browser.newContext({ locale: 'ja-JP' });
    await apiSignUp(customer.request, '陶房', { plan: 'free' });
    const stranger = await customer.newPage();
    expect((await stranger.goto('/ops/customers'))?.status()).toBe(404);
    await expect(stranger.locator('body')).not.toContainText('メールを送れていません');
    await customer.close();
  } finally {
    await withE2eDb(async (c) => {
      await c.query('delete from jobs where idempotency_key = $1', [key]);
      await c.query('delete from email_outbox where to_address = $1 and kind = $2', [
        email,
        'test',
      ]);
    });
  }
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('顧客管理');
  await expect(notice).toHaveCount(0);
});
