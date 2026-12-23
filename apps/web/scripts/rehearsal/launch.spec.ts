import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import decodeQR from 'qr/decode.js';
import sharp from 'sharp';
import { Studio } from '../../e2e/studio';
import { totpCode, totpStep } from '../../src/server/auth/totp';

// Chapters 12 and 13 of docs/LAUNCH.md in a browser, against the app that the earlier chapters have set up

const here = import.meta.dirname;
const work = process.env.REHEARSAL_DIR!;
const s = JSON.parse(readFileSync(path.join(work, 'services.json'), 'utf8')) as Record<
  string,
  string
>;
const PASSWORD = 'correct-horse-battery-9';
const state = async () =>
  (await (await fetch(`${s.control}/state`)).json()) as {
    mails: string[];
    files: string[];
    certs: string[];
    fly: string[];
    stripe: { events: [string, number[]][] };
  };

/** The text of a mail: subject and body are encoded for the way */
function read(mail: string) {
  const [head, ...rest] = mail.replaceAll('\r\n', '\n').split('\n\n');
  const body = rest.join('\n\n');
  const header = (name: string) =>
    new RegExp(`^${name}: (.*(?:\\n[ \\t].*)*)`, 'mi').exec(head!)?.[1] ?? '';
  const words = (value: string) =>
    value
      .replace(/\?=\s+=\?/g, '?==?')
      .replace(/=\?utf-8\?(b|q)\?(.*?)\?=/gi, (_, kind: string, text: string) =>
        kind.toLowerCase() === 'b'
          ? Buffer.from(text, 'base64').toString()
          : decodeURIComponent(text.replaceAll('_', ' ').replace(/=([0-9A-F]{2})/g, '%$1')),
      );
  const encoding = header('Content-Transfer-Encoding').toLowerCase();
  const text =
    encoding === 'base64'
      ? Buffer.from(body, 'base64').toString()
      : encoding === 'quoted-printable'
        ? Buffer.from(
            body
              .replace(/=\n/g, '')
              .replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))),
            'latin1',
          ).toString()
        : body;
  return {
    to: header('To'),
    from: words(header('From')),
    subject: words(header('Subject')),
    replyTo: header('Reply-To'),
    text,
  };
}
async function mailTo(address: string, subject: RegExp) {
  let found: ReturnType<typeof read> | undefined;
  await expect
    .poll(
      async () => {
        found = (await state()).mails
          .map(read)
          .filter((m) => m.to.includes(address) && subject.test(m.subject))
          .at(-1);
        return !!found;
      },
      { timeout: 30_000, message: `a mail to ${address} about ${subject}` },
    )
    .toBe(true);
  return found!;
}
const linkIn = (text: string) => /https:\/\/\S+/.exec(text)![0];
const admin = (...args: string[]) =>
  execFileSync('node', ['exec.mjs', 'apps/web/dist/admin.mjs', ...args], {
    cwd: here,
    encoding: 'utf8',
  });

const errors: string[] = [];
function watch(context: BrowserContext) {
  context.on('console', (m) => {
    if (m.type() === 'error' && !/GL Driver Message|GPU stall/.test(m.text()))
      errors.push(`${m.page()?.url()}: ${m.text()}`);
  });
  context.on('weberror', (e) => void errors.push(String(e.error())));
}
const code = (key: string, offset = 0) => {
  const bits = [...key]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  return totpCode(
    Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2))),
    totpStep() + offset,
  );
};
async function signUp(page: Page, name: string, org: string, email: string) {
  await page.getByLabel('お名前').fill(name);
  await page.getByLabel('会社・団体名').fill(org);
  await page.getByLabel('メールアドレス').fill(email);
  await page.getByLabel('パスワード（10文字以上）').fill(PASSWORD);
  await page.getByRole('button', { name: 'アカウントを作成' }).click();
  const mail = await mailTo(email, /メールアドレス/);
  return { mail };
}
const heading = (page: Page) => page.getByRole('heading', { level: 1 }).first();

test('from the first visit to the end of the plan', async ({ page, context, browser }) => {
  test.setTimeout(900_000);
  watch(context);
  const studio = new Studio(page);
  const run = Date.now().toString(36);
  const owner = `owner-${run}@kiln-studio.test`;
  let org = '';
  let site = '';

  await test.step('1: the front page in three languages', async () => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    for (const [name, lang] of [
      ['English', 'en'],
      ['한국어', 'ko'],
      ['日本語', 'ja'],
    ] as const) {
      await page.locator('.mk-lang summary').click();
      await page.locator('.mk-lang').getByRole('link', { name }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
    }
    await page.goto('/ja/pricing');
    await expect(page.getByRole('region', { name: 'Personal' })).toContainText('1,980');
  });

  await test.step('9: the legal pages', async () => {
    for (const p of ['/terms', '/privacy', '/legal']) {
      await page.goto(p);
      const text = await page.locator('main').innerText();
      expect(text.includes('[LEGAL_'), p).toBe(false);
      if (p === '/legal') expect(text).toContain('株式会社ためし');
    }
  });

  await test.step('2: the studio without an account, and its site taken over', async () => {
    await page.goto('/try?template=studio');
    await studio.ready();
    await studio.editSection(0, '見出し', '土と火の、うつわ。');
    await studio.saved();
    await page.getByRole('button', { name: '公開', exact: true }).click();
    await page.getByRole('dialog').getByRole('link', { name: '新規登録' }).click();
    await page.waitForURL(/\/signup$/);
    const { mail } = await signUp(page, '窯元 花子', '窯の工房', owner);
    await page.waitForURL(/\/app\/[^/]+\/new$/);
    org = new URL(page.url()).pathname.split('/')[2]!;
    expect(mail.from).toContain('no-reply@mail.voxigon.test');
    expect(linkIn(mail.text)).toMatch(/^https:\/\/staging\.voxigon\.test\//);
    await page.getByRole('button', { name: 'このサイトを作成' }).click();
    await page.waitForURL(/\/sites\/[^/]+$/);
    site = new URL(page.url()).pathname.split('/').at(-1)!;
    await studio.ready();
    await expect(studio.preview.getByRole('heading', { level: 1 }).first()).toHaveText(
      '土と火の、うつわ。',
    );
    // The address has to be confirmed before anything goes public
    await page.goto(linkIn(mail.text));
    const confirm = page.getByRole('button', { name: /確認/ });
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await expect(page.getByText(/確認しました|確認済み/).first()).toBeVisible();
  });

  let address = '';
  await test.step('3: publish', async () => {
    await page.goto(`/app/${org}/sites/${site}`);
    await studio.ready();
    await page
      .getByRole('link', { name: '公開', exact: true })
      .or(page.getByRole('button', { name: '公開', exact: true }))
      .first()
      .click();
    await page.waitForURL(/\/publish$/);
    await page.getByRole('button', { name: '公開する', exact: true }).click();
    await expect(page.getByTestId('public-url')).toBeVisible({ timeout: 60_000 });
    address = (await page.getByTestId('public-url').getAttribute('href'))!;
    expect(address).toMatch(/^https:\/\/[a-z0-9-]+\.staging\.voxigon-sites\.test\/$/);
    const visitor = await context.newPage();
    const answer = (await visitor.goto(address))!;
    expect(answer.status()).toBe(200);
    await expect(heading(visitor)).toHaveText('土と火の、うつわ。');
    await expect(visitor.locator('body')).toContainText('Made with voxigon');
    await visitor.close();
  });

  await test.step('4: a message through the form', async () => {
    await page.goto(`/app/${org}/sites/${site}/forms`);
    await page.getByRole('button', { name: '自分のアドレスを追加' }).click();
    await expect(page.getByTestId('recipient').first()).toContainText(owner);
    const visitor = await context.newPage();
    await visitor.goto(`${address}contact`);
    const form = visitor.locator('form').first();
    for (const input of await form
      .locator('input:visible:not([tabindex="-1"]), textarea:visible')
      .all()) {
      const type = await input.getAttribute('type');
      if (type === 'checkbox') await input.check();
      else
        await input.fill(
          type === 'email'
            ? 'visitor@customer.test'
            : type === 'tel'
              ? '0312345678'
              : '展示会の相談です',
        );
    }
    for (const select of await form.locator('select:visible').all())
      await select.selectOption({ index: 1 });
    await form.getByRole('button').last().click();
    await expect(
      visitor.getByText(/送信しました|受け付けました|ありがとうございます/).first(),
    ).toBeVisible();
    await visitor.close();
    await page.goto(`/app/${org}/sites/${site}/forms`);
    await expect(page.getByTestId('submission').first()).toContainText('展示会の相談です');
    const told = await mailTo(owner, /お問い合わせ|フォーム|届きました/);
    console.log('form mail:', told.subject, '| reply to:', told.replyTo);
    expect(told.text).toContain('展示会の相談です');
  });

  await test.step('7: the plan, from checkout to Personal', async () => {
    await page.goto(`/app/${org}/billing`);
    await page
      .getByTestId('plan-personal')
      .getByRole('button', { name: 'Personal を申し込む' })
      .click();
    await page.waitForURL(/\/checkout\/cs_test_/);
    await page.getByRole('button', { name: '支払う（有効なテストカード）' }).click();
    await expect(page.getByTestId('billing-plan')).toHaveText(/^Personal/, { timeout: 30_000 });
    const mail = await mailTo(owner, /プラン|契約|お支払い|申し込み/);
    console.log('billing mail:', mail.subject);
    // Every notification of Stripe was accepted the first time
    const late = (await state()).stripe.events.filter(
      ([, d]) => d.length && (d.length > 1 || d[0] !== 200),
    );
    expect(late).toEqual([]);
  });

  await test.step('5: a domain of the customer', async () => {
    const host = `www-${run}.example.net`;
    await page.goto(`/app/${org}/sites/${site}/publish`);
    await page.getByLabel('追加するドメイン').fill(host);
    await page.getByRole('button', { name: 'ドメインを追加' }).click();
    const card = page.getByTestId(`domain-${host}`);
    await expect(card).toContainText('所有の確認待ち');
    const text = await card.innerText();
    expect(text).toContain('staging.voxigon-sites.test');
    const name = /_[a-z]+-verify\.www-[a-z0-9]+\.example\.net/.exec(text)![0];
    const value = (await card.getByTestId('txt-value').textContent())!;
    await fetch(`${s.control}/dns`, {
      method: 'POST',
      body: JSON.stringify({ name, type: 'TXT', values: [value] }),
    });
    await card.getByRole('button', { name: '所有を確認' }).click();
    await expect(card).toContainText('配信中（HTTPS）', { timeout: 90_000 });
    const visitor = await context.newPage();
    await visitor.goto(`https://${host}/`);
    await expect(heading(visitor)).toHaveText('土と火の、うつわ。');
    await expect(visitor.locator('body')).not.toContainText('Made with voxigon');
    await visitor.goto(address);
    await expect(visitor).toHaveURL(`https://${host}/`);
    await visitor.close();
  });

  await test.step('6: an invitation', async () => {
    const friend = `friend-${run}@kiln-studio.test`;
    await page.goto(`/app/${org}/members`);
    await page.getByLabel('メールアドレス').fill(friend);
    await page.getByRole('button', { name: '招待メールを送る' }).click();
    const mail = await mailTo(friend, /招待/);
    const other = await browser.newContext({
      ignoreHTTPSErrors: true,
      locale: 'ja-JP',
      baseURL: 'https://staging.voxigon.test',
    });
    watch(other);
    const their = await other.newPage();
    await their.goto(linkIn(mail.text));
    await their
      .getByRole('link', { name: '新規登録' })
      .or(their.getByRole('link', { name: 'アカウントを作成' }))
      .first()
      .click();
    await their.getByLabel('お名前').fill('窯元 次郎');
    const org2 = their.getByLabel('会社・団体名');
    if (await org2.isVisible()) await org2.fill('次郎の工房');
    await their.getByLabel('メールアドレス').fill(friend);
    await their.getByLabel('パスワード（10文字以上）').fill(PASSWORD);
    await their.getByRole('button', { name: 'アカウントを作成' }).click();
    const accept = their.getByRole('button', { name: /参加する/ });
    await accept.click();
    await their.waitForURL(new RegExp(`/app/${org}$`));
    await other.close();
  });

  await test.step('chapter 12: the first operator', async () => {
    console.log(admin('operator', 'grant', owner).trim());
    // The new right ends the sessions from before
    await page.goto('/ops/customers');
    await page.waitForURL(/\/login/);
    await page.getByLabel('メールアドレス').fill(owner);
    await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'ログイン', exact: true }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    console.log('sent to:', page.url());
    await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'QRコードを表示する', exact: true }).click();
    const { data, info } = await sharp(await page.getByTestId('two-factor-qr').screenshot())
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const key = new URL(
      decodeQR({ width: info.width, height: info.height, data }),
    ).searchParams.get('secret')!;
    await page.getByLabel('認証アプリに表示された6桁のコード').fill(code(key));
    await page.getByRole('button', { name: '2段階認証を有効にする', exact: true }).click();
    await expect(page.getByTestId('recovery-codes').getByRole('listitem')).toHaveCount(10);
    const goOn = page
      .getByRole('link', { name: /続ける|進む|開く/ })
      .or(page.getByRole('button', { name: /続ける|進む|完了|保存しました/ }))
      .first();
    console.log('then:', await goOn.innerText().catch(() => 'nothing'));
    await page.goto('/ops/customers');
    await expect(page.getByText('窯の工房').first()).toBeVisible();
    console.log(admin('ops', 'test-alert').trim());
    const mail = await mailTo(owner, /試験|テスト|確認の知らせ/);
    console.log('alert mail:', mail.subject);
  });

  await test.step('7: the plan ends', async () => {
    await page.goto(`/app/${org}/billing`);
    await page.getByRole('button', { name: '解約する' }).first().click();
    console.log(
      'dialog:',
      (await page.getByRole('dialog').innerText()).slice(0, 200).replaceAll('\n', ' / '),
    );
  });

  expect(errors).toEqual([]);
});
