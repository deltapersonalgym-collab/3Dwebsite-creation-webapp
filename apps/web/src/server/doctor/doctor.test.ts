import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { FONTS_VERSION } from '@/site-renderer/fonts';
import { testDb } from '../../../test/db';
import { dropDatabase } from '../../../test/drop-database';
import { FakeS3 } from '../../../test/fake-s3';
import { FakeStripe } from '../../../test/fake-stripe';
import { MailServer } from '../../../test/mail-server';
import { runBillingSetup } from '../billing/setup';
import { emailOutbox, jobs } from '../db/schema';
import type { DnsLookup } from '../domains/dns';
import { FACE_IDS } from '../fonts/families';
import { packedName } from '../fonts/library';
import { runDoctor } from './index';
import { formatReport, type CheckLevel, type DoctorReport } from './report';

const APP = 'https://app.voxigon.test';
const SITES = 'voxigon-sites.test';
const SECRETS = {
  STRIPE_SECRET_KEY: 'sk_test_do_not_show_0123456789',
  S3_SECRET_ACCESS_KEY: 'storage-secret-do-not-show',
  AI_API_KEY: 'inference-key-do-not-show',
  FLY_API_TOKEN: 'fly-token-do-not-show',
  SESSION_SECRET: 'session-secret-do-not-show-0123456789abcdef',
  DATA_ENCRYPTION_KEY: 'data-key-do-not-show-0123456789abcdef0123456789',
};

const json = (body: unknown, status = 200) => Response.json(body, { status });

/** The typefaces as the build packs them, but empty */
let fonts: string;
beforeAll(async () => {
  fonts = await mkdtemp(path.join(tmpdir(), 'voxigon-doctor-'));
  const manifest = JSON.stringify({ version: FONTS_VERSION, faces: {} });
  await writeFile(path.join(fonts, 'manifest.json'), manifest);
  for (const face of FACE_IDS) await writeFile(path.join(fonts, packedName(face)), '');
});
afterAll(() => rm(fonts, { recursive: true }));

/** A staging environment in which everything is in order. A test breaks one thing in it */
class Outside {
  readonly s3 = new FakeS3('voxigon-files');
  readonly stripe = new FakeStripe(null, { empty: true });
  mail = new MailServer();
  env: Record<string, string> = {};
  dnsRecords: Record<string, string[]> = {
    [`A *.${SITES}`]: ['203.0.113.10'],
    [`AAAA *.${SITES}`]: ['2001:db8::10'],
    'TXT _dmarc.voxigon.test': ['v=DMARC1; p=quarantine; rua=mailto:dmarc@voxigon.test'],
  };
  /** The answers of the services that are reached through https, by the beginning of their address */
  answers: Record<string, (url: URL, init?: RequestInit) => Response | Promise<Response>> = {
    'https://inference.voxigon.test/v1/models': () => json({ data: [{ id: 'example/model' }] }),
    [`${APP}/api/health`]: () => json({ status: 'ok', env: 'staging', checks: { database: 'ok' } }),
    'https://voxigon-doctor-': () => new Response('サイトが見つかりません', { status: 404 }),
    'https://api.machines.dev/v1/apps/voxigon-staging/certificates/': () =>
      json({
        configured: true,
        status: 'active',
        certificates: [{ source: 'fly', status: 'active' }],
      }),
  };

  async start() {
    const s3 = await this.s3.start();
    this.s3.keepsVersions = true;
    await this.stripe.start();
    this.env = {
      APP_ENV: 'staging',
      APP_BASE_URL: APP,
      DATABASE_URL: inject('databaseUrl'),
      DATABASE_DIRECT_URL: inject('databaseDirectUrl'),
      STORAGE_DRIVER: 's3',
      S3_BUCKET: 'voxigon-files',
      S3_ENDPOINT: s3,
      S3_FORCE_PATH_STYLE: 'true',
      S3_ACCESS_KEY_ID: 'storage-id',
      MAIL_DRIVER: 'smtp',
      MAIL_FROM: 'voxigon <no-reply@mail.voxigon.test>',
      SMTP_URL: await this.mail.listen(),
      AI_DRIVER: 'openai_compatible',
      AI_BASE_URL: 'https://inference.voxigon.test/v1',
      AI_MODEL: 'example/model',
      AI_MODEL_REVISION: 'abc123',
      AI_PRICE_INPUT_YEN_PER_MTOK: '30',
      AI_PRICE_OUTPUT_YEN_PER_MTOK: '120',
      SITES_BASE_DOMAIN: SITES,
      DOMAIN_A_RECORDS: '203.0.113.10',
      DOMAIN_AAAA_RECORDS: '2001:DB8:0::10',
      CERT_DRIVER: 'fly',
      FLY_APP_NAME: 'voxigon-staging',
      SITE_RUNTIME_DIR: inject('siteRuntimeDir'),
      FONTS_DIR: fonts,
      STRIPE_API_BASE: this.stripe.url,
      ...SECRETS,
    };
    const { message } = await runBillingSetup(this.env, ['--apply']);
    for (const [, name, value] of message.matchAll(/^([A-Z_]+)=(\S+)$/gm)) this.env[name!] = value!;
    this.stripe.taxRates.set('txr_1', {
      id: 'txr_1',
      active: true,
      inclusive: true,
      percentage: 10,
    });
    this.env.STRIPE_TAX_RATE_ID = 'txr_1';
  }

  stop = () => Promise.all([this.s3.stop(), this.stripe.stop(), this.mail.close()]);

  private readonly fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === '127.0.0.1') return fetch(input, init);
    const found = Object.entries(this.answers).find(([start]) => url.href.startsWith(start));
    if (!found) throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
    return found[1](url, init);
  };

  private readonly dns: DnsLookup = {
    txt: async (name) => this.dnsRecords[`TXT ${name}`] ?? [],
    cname: async () => [],
    a: async (name) => this.dnsRecords[`A ${name.replace(/^[^.]+/, '*')}`] ?? [],
    aaaa: async (name) => this.dnsRecords[`AAAA ${name.replace(/^[^.]+/, '*')}`] ?? [],
  };

  doctor = (options: { mailTo?: string } = {}) =>
    runDoctor(this.env, { ...options, fetchImpl: this.fetchImpl, dns: this.dns });
}

const text = (report: DoctorReport) => formatReport(report, '点検');
const of = (report: DoctorReport, ...levels: CheckLevel[]) =>
  report.sections
    .filter((s) => !s.title.includes('接続'))
    .flatMap((s) => s.checks.map((c) => ({ ...c, section: s.title })))
    // The test database has one role for everything, no operator, no worker, and the mails of the other tests
    .filter((c) => levels.includes(c.level))
    .filter((c) => !['運営者', 'ワーカー', '送ったメール'].includes(c.name))
    .map((c) => `${c.section}｜${c.name}｜${c.detail}`);

describe('doctor', () => {
  let outside: Outside;
  beforeEach(async () => {
    outside = new Outside();
    await outside.start();
  });
  afterEach(() => outside.stop());

  it('finds nothing wrong with an environment that is in order, and leaves nothing behind', async () => {
    const report = await outside.doctor();
    expect(of(report, 'warn', 'error')).toEqual([]);
    const all = text(report);
    for (const line of [
      'staging に必要な値はそろっています',
      'voxigon-files に書き込み、読み戻し、削除しました',
      '鍵のない相手は読めません',
      'メールサーバーにログインできました',
      'voxigon.test の DMARC の設定があります（p=quarantine）',
      'Personal 月払い：1,980円（税込）',
      'Team 年払い：71,760円（税込）',
      '支払い方法と請求書の画面を開けます',
      '返金した額を請求書に出せます',
      '請求書に内訳が出ます（10%・内税）',
      `支払いと契約の変化が ${APP}/api/v1/billing/stripe/webhook に届きます`,
      'example/model を使えます',
      `${APP} で動いています`,
      `*.${SITES} に届きます`,
      `*.${SITES}：発行済みです`,
      `書体：${FACE_IDS.length} 個のファイルがそろっています`,
    ])
      expect(all).toContain(line);
    expect(outside.s3.files).toEqual([]);
    expect(outside.mail.messages).toEqual([]);
    for (const secret of Object.values(SECRETS)) expect(all).not.toContain(secret);
  });

  it('sends one mail when it is asked to', async () => {
    const report = await outside.doctor({ mailTo: 'operator@voxigon.test' });
    expect(text(report)).toContain('operator@voxigon.test に確認のメールを1通送りました');
    expect(outside.mail.commands.filter((c) => c.startsWith('RCPT'))).toEqual([
      'RCPT TO:<operator@voxigon.test>',
    ]);
  });

  it('names what is missing and still checks the rest', async () => {
    delete outside.env.MAIL_FROM;
    delete outside.env.S3_SECRET_ACCESS_KEY;
    const report = await outside.doctor();
    expect(report.ok).toBe(false);
    expect(of(report, 'error')).toEqual([
      expect.stringContaining('S3_SECRET_ACCESS_KEY が未設定です'),
      expect.stringContaining('MAIL_FROM に送信元のアドレスを設定してください'),
    ]);
    expect(text(report)).toContain('Personal 月払い：1,980円（税込）');
  });

  it('finds typefaces that were not deployed, all or one of them', async () => {
    const missing = path.join(fonts, packedName(FACE_IDS.at(-1)!));
    await rm(missing);
    expect(of(await outside.doctor(), 'error')).toEqual([expect.stringContaining(missing)]);
    await writeFile(missing, '');
    outside.env.FONTS_DIR = '/nowhere';
    expect(of(await outside.doctor(), 'error')).toEqual([
      expect.stringContaining('voxigon が配る書体を使うサイトを公開できません'),
    ]);
  });

  it('has one problem with an empty database: nobody has migrated it yet', async () => {
    const adminUrl =
      process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://mirai:mirai@localhost:5432/postgres';
    const name = `mirai_test_doctor_${randomBytes(4).toString('hex')}`;
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`create database "${name}"`);
    await admin.end();
    try {
      const url = Object.assign(new URL(adminUrl), { pathname: `/${name}` }).toString();
      outside.env.DATABASE_URL = url;
      outside.env.DATABASE_DIRECT_URL = url;
      const report = await outside.doctor();
      const problems = report.sections.flatMap((s) => s.checks).filter((c) => c.level === 'error');
      expect(problems.map((c) => c.name)).toEqual(['マイグレーション']);
      expect(text(report)).toContain('表ができてから確かめます');
      expect(text(report)).not.toContain('ワーカー');
    } finally {
      await dropDatabase(adminUrl, name);
    }
  });

  it('finds mail that is waiting, and mail that was given up after a day of trying', async () => {
    const { db, close } = testDb();
    const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
    const mail = { toAddress: 'x@example.test', subject: '-', bodyText: '-', kind: 'doctor.test' };
    const line = async () => {
      const report = await outside.doctor();
      return report.sections.flatMap((s) => s.checks).find((c) => c.name === '送ったメール');
    };
    try {
      const [waiting] = await db.insert(emailOutbox).values(mail).returning();
      const [job] = await db
        .insert(jobs)
        .values({
          type: 'email.send',
          payload: { outboxId: waiting!.id },
          idempotencyKey: `email:${waiting!.id}`,
          createdAt: ago(1),
          runAt: ago(-1),
        })
        .returning();
      expect(await line()).toMatchObject({
        level: 'warn',
        detail: expect.stringMatching(/15分以上待っているものが \d+ 通.*mail list/),
      });
      await db.delete(jobs).where(eq(jobs.id, job!.id));
      await db
        .update(emailOutbox)
        .set({ status: 'failed', createdAt: ago(25) })
        .where(eq(emailOutbox.id, waiting!.id));
      expect(await line()).toMatchObject({
        level: 'warn',
        detail: expect.stringMatching(/送れなかったものが \d+ 通.*mail list/),
      });
    } finally {
      await db.delete(emailOutbox).where(eq(emailOutbox.kind, mail.kind));
      await close();
    }
  });

  it('stops at a value that cannot be read', async () => {
    outside.env.APP_BASE_URL = 'app.voxigon.test';
    const report = await outside.doctor();
    expect(report.ok).toBe(false);
    expect(report.sections).toHaveLength(1);
    expect(text(report)).toContain('値の書き方：APP_BASE_URL');
  });

  describe('storage', () => {
    it.each([
      [{ status: 403, code: 'InvalidAccessKeyId' }, 'S3_ACCESS_KEY_ID が違います'],
      [{ status: 403, code: 'SignatureDoesNotMatch' }, 'S3_SECRET_ACCESS_KEY が違います'],
      [{ status: 403, code: 'AccessDenied' }, '読み書きする権限がありません'],
      [{ status: 404, code: 'NoSuchBucket' }, 'S3_BUCKET の名前のバケットがありません'],
    ])('explains %o', async (refuse, advice) => {
      outside.s3.refuse = refuse;
      const errors = of(await outside.doctor(), 'error');
      expect(errors).toEqual([expect.stringContaining(advice)]);
      expect(errors[0]).toContain(refuse.code);
    });

    it('explains a server that does not answer', async () => {
      outside.env.S3_ENDPOINT = 'http://127.0.0.1:9';
      expect(of(await outside.doctor(), 'error')).toEqual([
        expect.stringContaining('S3_ENDPOINT につながりません'),
      ]);
    });

    it('tells how to make a bucket keep what is deleted', async () => {
      outside.s3.keepsVersions = null;
      const report = await outside.doctor();
      expect(of(report, 'error')).toEqual([]);
      expect(of(report, 'warn')).toEqual([expect.stringContaining('ファイルを戻せません')]);
    });

    it('does not accept a bucket that everybody can read', async () => {
      outside.s3.isPublic = true;
      expect(of(await outside.doctor(), 'error')).toEqual([
        expect.stringContaining('バケットを非公開にしてください'),
      ]);
      expect(outside.s3.files).toEqual([]);
    });
  });

  describe('mail', () => {
    it('explains a wrong password without showing it', async () => {
      await outside.mail.close();
      outside.mail = new MailServer({ refuseLogin: true });
      outside.env.SMTP_URL = await outside.mail.listen();
      const report = await outside.doctor();
      expect(of(report, 'error')).toEqual([
        expect.stringContaining('SMTP_URL の利用者名かパスワードが違います'),
      ]);
      expect(text(report)).not.toContain('mail-account-password');
    });

    it('explains a server that does not answer', async () => {
      outside.env.SMTP_URL = 'smtp://user:secret@127.0.0.1:9';
      expect(of(await outside.doctor(), 'error')).toEqual([
        expect.stringContaining('メールサーバーにつながりません'),
      ]);
    });

    it('asks for a DMARC record', async () => {
      delete outside.dnsRecords['TXT _dmarc.voxigon.test'];
      expect(of(await outside.doctor(), 'warn')).toEqual([
        expect.stringContaining('_dmarc.mail.voxigon.test に TXT'),
      ]);
    });
  });

  describe('payments', () => {
    it('explains a key that Stripe does not know, once', async () => {
      outside.stripe.failNextApiCalls(1, 401, /prices/);
      const report = await outside.doctor();
      expect(of(report, 'error')).toEqual([
        expect.stringContaining('STRIPE_SECRET_KEY を確かめてください'),
      ]);
      expect(text(report)).not.toContain('Team 月払い');
    });

    it('finds prices, a portal and a tax rate that cannot be used', async () => {
      const { stripe, env } = outside;
      stripe.prices.get(env.STRIPE_PRICE_PERSONAL_MONTHLY!)!.active = false;
      stripe.prices.get(env.STRIPE_PRICE_TEAM_MONTHLY!)!.unit_amount = 9_800;
      env.STRIPE_PRICE_TEAM_YEARLY = 'price_unknown';
      stripe.portalConfigurations.get(env.STRIPE_PORTAL_CONFIGURATION!)!.active = false;
      stripe.taxRates.get('txr_1')!.inclusive = false;
      const report = await outside.doctor();
      expect(of(report, 'error')).toEqual([
        expect.stringContaining('Personal 月払い｜この価格では申し込めません（inactive）'),
        expect.stringContaining('Team 年払い｜価格を読めません'),
        expect.stringContaining('この設定は止められています'),
        expect.stringContaining('内税（Inclusive）で有効なものではありません'),
      ]);
      expect(of(report, 'warn')).toEqual([
        expect.stringContaining('9,800円（税込）。コードの一覧（7,980円）と違います'),
      ]);
    });

    it('finds a missing, a stopped and an incomplete webhook', async () => {
      const [hook] = outside.stripe.webhookEndpoints.values();
      hook!.enabled_events = hook!.enabled_events.slice(1);
      expect(of(await outside.doctor(), 'error')).toEqual([
        expect.stringContaining('受け取る種類が足りません'),
      ]);
      outside.stripe.webhookEndpoints.clear();
      expect(of(await outside.doctor(), 'error')).toEqual([
        expect.stringContaining('/api/v1/billing/stripe/webhook への通知がありません'),
      ]);
    });

    it('finds a key that may not read payments', async () => {
      outside.stripe.failNextApiCalls(1, 403, /charges/);
      expect(of(await outside.doctor(), 'warn', 'error')).toEqual([
        expect.stringMatching(/返金｜支払いを読めないため.*鍵に権限があるか.*403/),
      ]);
    });

    it('finds out that invoices are not listed with their payments', async () => {
      outside.stripe.refusePaymentsOfInvoices = true;
      const problems = of(await outside.doctor(), 'warn', 'error');
      outside.stripe.refusePaymentsOfInvoices = false;
      expect(problems).toEqual([
        expect.stringMatching(
          /返金｜支払いを読めないため、返金した額を請求書に出せません（.*data\.payments.*400/,
        ),
      ]);
    });

    it('does not take a restricted key for a problem', async () => {
      outside.stripe.failNextApiCalls(1, 403, /webhook_endpoints/);
      const report = await outside.doctor();
      expect(of(report, 'warn', 'error')).toEqual([]);
      expect(text(report)).toContain('アプリの鍵では通知の設定を読めません');
    });
  });

  describe('inference', () => {
    const models = 'https://inference.voxigon.test/v1/models';
    it.each<[string, () => Response, string]>([
      ['a wrong key', () => json({}, 401), 'AI_API_KEY を受け付けません'],
      ['an unknown model', () => json({ data: [{ id: 'another/model' }] }), '一覧にありません'],
      ['a failure', () => json({}, 500), 'エラーを返しました（500）'],
    ])('explains %s', async (_, answer, advice) => {
      outside.answers[models] = answer;
      expect(of(await outside.doctor(), 'error')).toEqual([expect.stringContaining(advice)]);
    });

    it('never asks for a text, and accepts a service without a list', async () => {
      const asked: string[] = [];
      outside.answers = {
        'https://inference.voxigon.test/': (url, init) => {
          asked.push(`${init?.method ?? 'GET'} ${url.pathname}`);
          return json({}, 404);
        },
        ...Object.fromEntries(
          Object.entries(outside.answers).filter(([start]) => start !== models),
        ),
      };
      const report = await outside.doctor();
      expect(of(report, 'warn', 'error')).toEqual([]);
      expect(asked).toEqual(['GET /v1/models']);
      expect(text(report)).toContain('モデルの一覧がないサービス');
    });

    it('says whether people on Free can use the AI, as the front page depends on it', async () => {
      expect(text(await outside.doctor())).toContain('Free では AI を使えません');
      outside.env.AI_FREE_ALLOWANCE_YEN = '20';
      expect(text(await outside.doctor())).toContain('1か月に 20 円まで AI を使えます');
    });
  });

  describe('addresses and certificates', () => {
    it('finds missing DNS records and certificates', async () => {
      outside.dnsRecords = {};
      outside.answers = Object.fromEntries(
        Object.entries(outside.answers).filter(([start]) => !start.startsWith(APP)),
      );
      outside.answers['https://api.machines.dev/v1/apps/voxigon-staging/certificates/'] = (url) =>
        url.pathname.includes('app.voxigon.test')
          ? json({ configured: false, status: 'pending_validation', certificates: [] })
          : json({ error: 'not found' }, 404);
      expect(of(await outside.doctor(), 'error')).toEqual([
        expect.stringContaining(`${APP} を開けません。DNS と証明書を確かめてください（ENOTFOUND）`),
        expect.stringContaining(`*.${SITES} の DNS の設定がありません`),
        expect.stringContaining('まだ発行されていません（pending_validation）'),
        expect.stringContaining(`fly certs add "*.${SITES}" -a voxigon-staging`),
      ]);
    });

    it('finds a wrong address for the domains of the customers', async () => {
      outside.env.DOMAIN_A_RECORDS = '203.0.113.11';
      outside.env.DOMAIN_AAAA_RECORDS = '2001:db8::11';
      expect(of(await outside.doctor(), 'warn', 'error')).toEqual([
        expect.stringContaining(
          `DOMAIN_A_RECORDS｜203.0.113.11 は、*.${SITES} の向き先（203.0.113.10）と違います`,
        ),
        expect.stringContaining(
          `DOMAIN_AAAA_RECORDS｜2001:db8::11 は、*.${SITES} の向き先（2001:db8::10）と違います`,
        ),
      ]);
    });

    it('finds a name that is registered but would lead nowhere, and its missing certificate', async () => {
      // www.app.voxigon.test and voxigon-sites.test
      outside.dnsRecords['A *.app.voxigon.test'] = ['203.0.113.10'];
      outside.dnsRecords['AAAA *.test'] = ['2001:db8::10'];
      expect(of(await outside.doctor(), 'warn', 'error')).toEqual([
        expect.stringContaining('www.app.voxigon.test は DNS にありますが'),
        expect.stringContaining(`${SITES} は DNS にありますが`),
      ]);
      outside.env.APP_EXTRA_HOSTS = `www.app.voxigon.test, ${SITES}, voxigon-staging.fly.dev`;
      const asked: string[] = [];
      outside.answers['https://api.machines.dev/v1/apps/voxigon-staging/certificates/'] = (url) => {
        const host = decodeURIComponent(url.pathname.split('/')[5]!);
        if (!asked.includes(host)) asked.push(host);
        return host === SITES
          ? json({ error: 'not found' }, 404)
          : json({
              configured: true,
              status: 'active',
              certificates: [{ source: 'fly', status: 'active' }],
            });
      };
      expect(of(await outside.doctor(), 'warn', 'error')).toEqual([
        expect.stringContaining(`fly certs add "${SITES}" -a voxigon-staging`),
      ]);
      expect(asked).toEqual(['app.voxigon.test', `*.${SITES}`, 'www.app.voxigon.test', SITES]);
    });

    it('says that nothing runs yet when only the platform answers', async () => {
      const nobody = () => new Response('no machine', { status: 502 });
      outside.answers[`${APP}/api/health`] = nobody;
      outside.answers['https://voxigon-doctor-'] = nobody;
      const wait =
        'には届きますが、アプリが動いていません（502）。はじめての配備の前なら、このままで正常です';
      expect(of(await outside.doctor(), 'error')).toEqual([
        expect.stringContaining(`${APP} ${wait}`),
        expect.stringContaining(`*.${SITES} ${wait}`),
      ]);
    });

    it('finds another environment, a broken part and a foreign server behind the addresses', async () => {
      const health = `${APP}/api/health`;
      outside.answers[health] = () => json({ status: 'ok', env: 'production', checks: {} });
      expect(of(await outside.doctor(), 'error')).toEqual([
        expect.stringContaining('別の環境（production）が動いています'),
      ]);
      outside.answers[health] = () =>
        json(
          { status: 'degraded', env: 'staging', checks: { database: 'ok', storage: 'error' } },
          503,
        );
      outside.answers['https://voxigon-doctor-'] = () => new Response('Welcome', { status: 200 });
      delete outside.dnsRecords[`AAAA *.${SITES}`];
      const report = await outside.doctor();
      expect(of(report, 'error')).toEqual([
        expect.stringContaining('異常があります（storage）'),
        expect.stringContaining(`*.${SITES} では、voxigon ではないものが応答しています（200）`),
      ]);
      expect(of(report, 'warn')).toEqual([expect.stringContaining('IPv6 のアドレスがありません')]);
    });

    it('explains a token that may not handle certificates', async () => {
      outside.answers['https://api.machines.dev/v1/apps/voxigon-staging/certificates/'] = () =>
        json({ error: 'unauthorized' }, 401);
      expect(of(await outside.doctor(), 'error')).toEqual([
        expect.stringContaining('FLY_API_TOKEN では証明書を扱えません'),
      ]);
    });
  });
});
