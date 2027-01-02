import { describe, expect, it } from 'vitest';
import {
  aiBaseUrlAllowed,
  ConfigError,
  operatorsNeedTwoFactor,
  parseConfig,
  searchConsoleDriver,
  senderDomain,
} from './config';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  SESSION_SECRET: 'x'.repeat(40),
};

describe('parseConfig', () => {
  it('開発環境は既定値で起動できる', () => {
    const c = parseConfig(base);
    expect(c.APP_ENV).toBe('development');
    expect(c.STORAGE_DRIVER).toBe('local');
    expect(c.WORKER_CONCURRENCY).toBe(4);
  });

  it('response headers: strict by default, and a typo stops the start instead of weakening them', () => {
    const c = parseConfig(base);
    expect([c.CSP_MODE, c.HSTS_MAX_AGE, c.HSTS_PRELOAD]).toEqual(['enforce', 31_536_000, false]);
    expect(parseConfig({ ...base, CSP_MODE: 'report-only' }).CSP_MODE).toBe('report-only');
    expect(parseConfig({ ...base, HSTS_MAX_AGE: '0' }).HSTS_MAX_AGE).toBe(0);
    for (const wrong of [{ CSP_MODE: 'off' }, { HSTS_MAX_AGE: '-1' }, { HSTS_PRELOAD: 'yes' }])
      expect(() => parseConfig({ ...base, ...wrong })).toThrowError(ConfigError);
  });

  it('logins: 14 days without use, 30 days in any case; nonsense stops the start', () => {
    const c = parseConfig(base);
    expect([c.SESSION_IDLE_HOURS, c.SESSION_MAX_HOURS]).toEqual([14 * 24, 30 * 24]);
    const short = parseConfig({ ...base, SESSION_IDLE_HOURS: '1', SESSION_MAX_HOURS: '12' });
    expect([short.SESSION_IDLE_HOURS, short.SESSION_MAX_HOURS]).toEqual([1, 12]);
    for (const wrong of [{ SESSION_IDLE_HOURS: '0' }, { SESSION_MAX_HOURS: 'forever' }])
      expect(() => parseConfig({ ...base, ...wrong })).toThrowError(ConfigError);
  });

  it('operators need two-factor login in production unless it is switched off explicitly', () => {
    const needs = (APP_ENV: 'development' | 'test' | 'staging' | 'production', v?: string) =>
      operatorsNeedTwoFactor({
        APP_ENV,
        OPS_REQUIRE_TWO_FACTOR: parseConfig({ ...base, OPS_REQUIRE_TWO_FACTOR: v })
          .OPS_REQUIRE_TWO_FACTOR,
      });
    expect(needs('production')).toBe(true);
    expect([needs('development'), needs('test'), needs('staging')]).toEqual([false, false, false]);
    expect([needs('production', 'false'), needs('staging', 'true')]).toEqual([false, true]);
    expect(() => parseConfig({ ...base, OPS_REQUIRE_TWO_FACTOR: 'no' })).toThrowError(ConfigError);
  });

  it('AI の時間切れは fetch の応答の頭の打ち切り（300 秒）より短い値だけを受け付ける（P1 の評価で見つけた）', () => {
    expect(parseConfig({ ...base, AI_TIMEOUT_MS: '290000' }).AI_TIMEOUT_MS).toBe(290_000);
    expect(() => parseConfig({ ...base, AI_TIMEOUT_MS: '600000' })).toThrowError(ConfigError);
  });

  it('推論の要求に足す項目は JSON のオブジェクトで、思考の制御・標本の取り方の名前だけを受け付ける（P1）', () => {
    expect(parseConfig(base).AI_REQUEST_EXTRA).toBeUndefined();
    expect(
      parseConfig({
        ...base,
        AI_REQUEST_EXTRA: '{"chat_template_kwargs":{"enable_thinking":false},"top_p":0.9}',
      }).AI_REQUEST_EXTRA,
    ).toEqual({ chat_template_kwargs: { enable_thinking: false }, top_p: 0.9 });
    const problems = (v: string) => {
      try {
        parseConfig({ ...base, AI_REQUEST_EXTRA: v });
        return '';
      } catch (e) {
        return (e as ConfigError).problems.join('\n');
      }
    };
    // 出力の上限・数・形式・宛先を変える名前は、原価の見込みと検証を崩すので拒否する
    expect(problems('{"max_tokens":99999}')).toContain('max_tokens');
    expect(problems('{"n":4,"stream":true}')).toContain('n, stream');
    expect(problems('[1]')).toContain('JSON のオブジェクト');
    expect(problems('{oops')).toContain('JSON のオブジェクト');
  });

  it('AI の手順の既定は監査済みの P0、描画の確認の既定は off（P1・描画の確認は設定で明示したときだけ）', () => {
    const c = parseConfig(base);
    expect(c.AI_PIPELINE).toBe('p0');
    expect(c.AI_RENDER_REVIEW).toBe('off');
    expect(c.AI_RENDER_REVIEW_MS).toBe(90_000);
    const p1 = parseConfig({ ...base, AI_PIPELINE: 'p1', AI_RENDER_REVIEW: 'on' });
    expect([p1.AI_PIPELINE, p1.AI_RENDER_REVIEW]).toEqual(['p1', 'on']);
    expect(() => parseConfig({ ...base, AI_PIPELINE: 'p2' })).toThrow(ConfigError);
  });

  it('終わったジョブの記録を残す日数は、0（消さない）か35以上だけを受け付ける', () => {
    const days = (v: string) => parseConfig({ ...base, JOB_RETENTION_DAYS: v }).JOB_RETENTION_DAYS;
    expect(parseConfig(base)).toMatchObject({ JOB_RETENTION_DAYS: 90, EMAIL_RETENTION_DAYS: 90 });
    expect([days('0'), days('35')]).toEqual([0, 35]);
    // 月ごとに1回だけ動く処理の記録が消えて、同じ月に2回動くのを防ぐ
    expect(() => days('34')).toThrowError(ConfigError);
    expect(() => days('-1')).toThrowError(ConfigError);
  });

  it('必須値の欠落を列挙して拒否する', () => {
    expect(() => parseConfig({})).toThrowError(ConfigError);
    try {
      parseConfig({});
    } catch (e) {
      const problems = (e as ConfigError).problems.join('\n');
      expect(problems).toContain('DATABASE_URL');
      expect(problems).toContain('SESSION_SECRET');
    }
  });

  it('本番ではローカル保存・例示用の鍵・http を拒否する', () => {
    let err: ConfigError | undefined;
    try {
      parseConfig({
        ...base,
        APP_ENV: 'production',
        APP_BASE_URL: 'http://example.com',
        SESSION_SECRET: 'dev-only-change-me-0123456789abcdef0123456789',
      });
    } catch (e) {
      err = e as ConfigError;
    }
    expect(err).toBeInstanceOf(ConfigError);
    const text = err!.problems.join('\n');
    expect(text).toContain('SESSION_SECRET');
    expect(text).toContain('https://');
    expect(text).toContain('STORAGE_DRIVER=s3');
    expect(text).toContain('MAIL_DRIVER=smtp');
    expect(text).toContain('AI_DRIVER=simulated は使えません');
    expect(text).toContain('DATA_ENCRYPTION_KEY が未設定');
  });

  it('保存する秘密の暗号鍵はセッションの鍵と別の値が必要', () => {
    let err: ConfigError | undefined;
    const secret = 'prod-secret-0123456789abcdef0123456789abcdef';
    try {
      parseConfig({
        ...base,
        APP_ENV: 'production',
        APP_BASE_URL: 'https://example.com',
        SESSION_SECRET: secret,
        DATA_ENCRYPTION_KEY: secret,
      });
    } catch (e) {
      err = e as ConfigError;
    }
    expect(err!.problems.join('\n')).toContain('DATA_ENCRYPTION_KEY には SESSION_SECRET と別の');
  });

  it('本番の推論は https・モデル・revision・鍵が必要', () => {
    let err: ConfigError | undefined;
    try {
      parseConfig({
        ...base,
        APP_ENV: 'production',
        APP_BASE_URL: 'https://example.com',
        AI_DRIVER: 'openai_compatible',
        AI_BASE_URL: 'http://inference.example.com/v1',
      });
    } catch (e) {
      err = e as ConfigError;
    }
    const text = err!.problems.join('\n');
    expect(text).toContain('AI_BASE_URL');
    expect(text).toContain('AI_MODEL が未設定');
    expect(text).toContain('AI_MODEL_REVISION');
    expect(text).toContain('AI_API_KEY');
    // 単価が未設定の実推論は起動しない（P1-A-002）
    expect(text).toContain('AI_PRICE_INPUT_YEN_PER_MTOK が未設定');
    expect(text).toContain('AI_PRICE_OUTPUT_YEN_PER_MTOK が未設定');
  });

  describe('推論の単価：未設定と明示の 0 を区別する（P1-A-002）', () => {
    const price = (env: Record<string, string>) => {
      const c = parseConfig({ ...base, ...env });
      return [c.AI_PRICE_INPUT_YEN_PER_MTOK, c.AI_PRICE_OUTPUT_YEN_PER_MTOK];
    };

    it('未設定・空・空白だけの値は「単価が分からない」（undefined）で、0 にしない', () => {
      expect(price({})).toEqual([undefined, undefined]);
      expect(price({ AI_PRICE_INPUT_YEN_PER_MTOK: '30' })).toEqual([30, undefined]);
      expect(price({ AI_PRICE_OUTPUT_YEN_PER_MTOK: '120' })).toEqual([undefined, 120]);
      expect(
        price({ AI_PRICE_INPUT_YEN_PER_MTOK: '', AI_PRICE_OUTPUT_YEN_PER_MTOK: '120' }),
      ).toEqual([undefined, 120]);
      expect(
        price({ AI_PRICE_INPUT_YEN_PER_MTOK: '  ', AI_PRICE_OUTPUT_YEN_PER_MTOK: '' }),
      ).toEqual([undefined, undefined]);
    });

    it('明示の 0 は 0（無料）、正の値はその単価。負の値・数でない値は拒否する', () => {
      expect(
        price({ AI_PRICE_INPUT_YEN_PER_MTOK: '0', AI_PRICE_OUTPUT_YEN_PER_MTOK: '0' }),
      ).toEqual([0, 0]);
      expect(
        price({ AI_PRICE_INPUT_YEN_PER_MTOK: '30', AI_PRICE_OUTPUT_YEN_PER_MTOK: '120.5' }),
      ).toEqual([30, 120.5]);
      expect(() => price({ AI_PRICE_INPUT_YEN_PER_MTOK: '-1' })).toThrow(ConfigError);
      expect(() => price({ AI_PRICE_OUTPUT_YEN_PER_MTOK: 'free' })).toThrow(ConfigError);
    });

    it('ステージング・本番の実推論は両方の単価が要る。片方だけ・空は拒否し、明示の 0 は受け付ける', () => {
      const staging = {
        ...base,
        APP_ENV: 'staging',
        APP_BASE_URL: 'https://staging.example.com',
        STORAGE_DRIVER: 's3',
        S3_BUCKET: 'b',
        S3_ACCESS_KEY_ID: 'k',
        S3_SECRET_ACCESS_KEY: 's',
        MAIL_DRIVER: 'smtp',
        MAIL_FROM: 'voxigon <no-reply@mail.voxigon.test>',
        SMTP_URL: 'smtp://user:pass@smtp.example.com:587',
        AI_DRIVER: 'openai_compatible',
        AI_BASE_URL: 'https://inference.example.com/v1',
        AI_MODEL: 'example/model',
        AI_MODEL_REVISION: 'abc123',
        AI_API_KEY: 'k',
        SITES_BASE_DOMAIN: 'staging-sites.example.net',
        DOMAIN_CNAME_TARGET: 'voxigon-staging.fly.dev',
        CERT_DRIVER: 'fly',
        DOMAIN_A_RECORDS: '203.0.113.10',
        DOMAIN_AAAA_RECORDS: '2001:db8::10',
        FLY_API_TOKEN: 't',
        FLY_APP_NAME: 'voxigon-staging',
        DATA_ENCRYPTION_KEY: 'staging-data-key-0123456789abcdef0123456789',
      };
      const problems = (env: Record<string, string>) => {
        try {
          parseConfig({ ...staging, ...env });
          return [];
        } catch (e) {
          return (e as ConfigError).problems.filter((p) => p.startsWith('AI_PRICE_'));
        }
      };
      expect(problems({})).toHaveLength(2);
      expect(problems({ AI_PRICE_INPUT_YEN_PER_MTOK: '30' })).toEqual([
        expect.stringContaining('AI_PRICE_OUTPUT_YEN_PER_MTOK が未設定'),
      ]);
      expect(
        problems({ AI_PRICE_INPUT_YEN_PER_MTOK: '', AI_PRICE_OUTPUT_YEN_PER_MTOK: '120' }),
      ).toEqual([expect.stringContaining('AI_PRICE_INPUT_YEN_PER_MTOK が未設定')]);
      expect(
        problems({ AI_PRICE_INPUT_YEN_PER_MTOK: '0', AI_PRICE_OUTPUT_YEN_PER_MTOK: '0' }),
      ).toEqual([]);
      expect(
        problems({ AI_PRICE_INPUT_YEN_PER_MTOK: '30', AI_PRICE_OUTPUT_YEN_PER_MTOK: '120' }),
      ).toEqual([]);
    });
  });

  it('ステージング・本番では検索データの模擬を拒否し、Google 接続には OAuth クライアントが必要', () => {
    const problems = (env: Record<string, string>) => {
      try {
        parseConfig({
          ...base,
          APP_ENV: 'production',
          APP_BASE_URL: 'https://example.com',
          ...env,
        });
        return '';
      } catch (e) {
        return (e as ConfigError).problems.join('\n');
      }
    };
    expect(problems({ SEARCH_CONSOLE_DRIVER: 'simulated' })).toContain(
      'SEARCH_CONSOLE_DRIVER=simulated は使えません',
    );
    const google = problems({ SEARCH_CONSOLE_DRIVER: 'google' });
    expect(google).toContain('GOOGLE_OAUTH_CLIENT_ID が未設定');
    expect(google).toContain('GOOGLE_OAUTH_CLIENT_SECRET が未設定');
    expect(
      problems({
        SEARCH_CONSOLE_DRIVER: 'google',
        GOOGLE_OAUTH_TOKEN_URL: 'http://127.0.0.1:9/token',
      }),
    ).toContain('GOOGLE_OAUTH_TOKEN_URL は https://');
    // 未設定なら本番は接続しない（none）。開発・試験は模擬
    expect(searchConsoleDriver({ ...parseConfig(base), APP_ENV: 'production' })).toBe('none');
    expect(searchConsoleDriver(parseConfig(base))).toBe('simulated');
  });

  it('S3を設定したステージングは起動できる', () => {
    const c = parseConfig({
      ...base,
      APP_ENV: 'staging',
      APP_BASE_URL: 'https://staging.example.com',
      STORAGE_DRIVER: 's3',
      S3_BUCKET: 'b',
      S3_ACCESS_KEY_ID: 'k',
      S3_SECRET_ACCESS_KEY: 's',
      S3_FORCE_PATH_STYLE: 'true',
      MAIL_DRIVER: 'smtp',
      MAIL_FROM: 'voxigon <no-reply@mail.voxigon.test>',
      SMTP_URL: 'smtp://user:pass@smtp.example.com:587',
      AI_DRIVER: 'openai_compatible',
      AI_BASE_URL: 'https://inference.example.com/v1',
      AI_MODEL: 'example/model',
      AI_MODEL_REVISION: 'abc123',
      AI_API_KEY: 'k',
      AI_PRICE_INPUT_YEN_PER_MTOK: '30',
      AI_PRICE_OUTPUT_YEN_PER_MTOK: '120',
      SITES_BASE_DOMAIN: 'staging-sites.example.net',
      DOMAIN_CNAME_TARGET: 'voxigon-staging.fly.dev',
      CERT_DRIVER: 'fly',
      DOMAIN_A_RECORDS: '203.0.113.10',
      DOMAIN_AAAA_RECORDS: '2001:db8::10',
      FLY_API_TOKEN: 't',
      FLY_APP_NAME: 'voxigon-staging',
      DATA_ENCRYPTION_KEY: 'staging-data-key-0123456789abcdef0123456789',
    });
    expect(c.APP_ENV).toBe('staging');
    expect(c.S3_FORCE_PATH_STYLE).toBe(true);
    // 配備先の既定も P0 の手順・描画の確認は off（P1 は設定で明示したときだけ）
    expect(c.AI_PIPELINE).toBe('p0');
    expect(c.AI_RENDER_REVIEW).toBe('off');
  });

  it('knows a sender address that mails can really come from', () => {
    for (const [from, domain] of [
      ['voxigon <no-reply@mail.voxigon.test>', 'mail.voxigon.test'],
      ['no-reply@Voxigon.co.jp', 'voxigon.co.jp'],
      // The default, and the addresses of the examples
      ['voxigon <no-reply@localhost>', null],
      ['voxigon <no-reply@example.com>', null],
      ['voxigon <no-reply@mail.example.jp>', null],
      ['voxigon', null],
    ] as const)
      expect(senderDomain(from), from).toBe(domain);
    try {
      parseConfig({
        ...base,
        APP_ENV: 'production',
        APP_BASE_URL: 'https://voxigon.test',
        MAIL_DRIVER: 'smtp',
        SMTP_URL: 'smtp://user:pass@smtp.voxigon.test:587',
      });
      expect.unreachable();
    } catch (e) {
      expect((e as ConfigError).problems).toContainEqual(
        expect.stringContaining('MAIL_FROM に送信元のアドレスを設定してください'),
      );
    }
  });

  it('takes the bucket under the names that `fly storage create` sets', () => {
    const theirs = {
      BUCKET_NAME: 'their-bucket',
      AWS_ENDPOINT_URL_S3: 'https://storage.example.com',
      AWS_ACCESS_KEY_ID: 'their-id',
      AWS_SECRET_ACCESS_KEY: 'their-secret',
    };
    const bucket = (env: Record<string, string>) => {
      const c = parseConfig({ ...base, ...env });
      return [c.S3_BUCKET, c.S3_ENDPOINT, c.S3_ACCESS_KEY_ID, c.S3_SECRET_ACCESS_KEY];
    };
    expect(bucket(theirs)).toEqual(Object.values(theirs));
    expect(bucket({ ...theirs, S3_BUCKET: '', S3_ENDPOINT: ' ' })).toEqual(Object.values(theirs));
    // Their key would not open our bucket
    expect(bucket({ ...theirs, S3_BUCKET: 'ours', S3_ACCESS_KEY_ID: 'our-id' })).toEqual([
      'ours',
      undefined,
      'our-id',
      undefined,
    ]);
  });

  it('takes an empty value for a setting that was not made', () => {
    // As numbers they would be 0: no grace period, no AI for anybody, connections that are never closed
    const names = [
      'BILLING_GRACE_DAYS',
      'AI_MONTHLY_BUDGET_YEN',
      'AI_PLATFORM_MONTHLY_BUDGET_YEN',
      'DATABASE_IDLE_TIMEOUT_MS',
      'APP_BASE_URL',
      'STORAGE_DRIVER',
      'LEGAL_SELLER',
    ];
    for (const empty of ['', '  '])
      expect(parseConfig({ ...base, ...Object.fromEntries(names.map((n) => [n, empty])) })).toEqual(
        parseConfig(base),
      );
    expect(parseConfig({ ...base, AI_CLIENT_REQUEST_ID_HEADER: '' })).toMatchObject({
      AI_CLIENT_REQUEST_ID_HEADER: '',
    });
  });

  it('says in Japanese, and for all settings at once, what is wrong', () => {
    try {
      parseConfig({ APP_ENV: 'staging', APP_BASE_URL: 'voxigon.test', WORKER_CONCURRENCY: 'many' });
      expect.unreachable();
    } catch (err) {
      const { problems } = err as ConfigError;
      expect(problems.slice(0, 4)).toEqual([
        'DATABASE_URL は必須です',
        'APP_BASE_URL は https:// から始まる URL にしてください',
        'SESSION_SECRET は必須です（32文字以上）',
        expect.stringMatching(/^WORKER_CONCURRENCY：無効な入力/),
      ]);
      expect(problems.join('\n')).toContain('MAIL_DRIVER=smtp が必要です');
      expect(problems.filter((p) => p.includes('APP_BASE_URL'))).toHaveLength(1);
    }
  });

  it('starts a deployment without AI, and never one with invented answers', () => {
    const about = (AI_DRIVER?: string) => {
      try {
        parseConfig({ ...base, APP_ENV: 'staging', ...(AI_DRIVER && { AI_DRIVER }) });
        return [];
      } catch (err) {
        return (err as ConfigError).problems.filter((p) => /\bAI_/.test(p));
      }
    };
    expect(about('none')).toEqual([]);
    expect(about('simulated')).toEqual([
      expect.stringContaining('AI_DRIVER=simulated は使えません'),
    ]);
    expect(about()).toEqual(about('simulated'));
    expect(about('openai_compatible').length).toBeGreaterThan(3);
  });

  it('S3の鍵が欠けた本番設定は拒否する', () => {
    expect(() =>
      parseConfig({
        ...base,
        APP_ENV: 'production',
        APP_BASE_URL: 'https://example.com',
        STORAGE_DRIVER: 's3',
      }),
    ).toThrowError(/S3_BUCKET/);
  });

  it('本番の公開は別ドメイン・実際の証明書・案内用の向き先が必要（模擬・試験用の待ちは拒否）', () => {
    const problems = (env: Record<string, string>) => {
      try {
        parseConfig({
          ...base,
          APP_ENV: 'production',
          APP_BASE_URL: 'https://app.example.com',
          ...env,
        });
        return '';
      } catch (e) {
        return (e as ConfigError).problems.join('\n');
      }
    };
    const dflt = problems({});
    expect(dflt).toContain('SITES_BASE_DOMAIN に公開用のドメイン');
    expect(dflt).toContain('CERT_DRIVER=fly または on_demand');
    // 管理画面と同じ登録ドメイン配下は Cookie を共有しうるため拒否
    expect(problems({ SITES_BASE_DOMAIN: 'example.com' })).toContain(
      '管理画面のホスト名と別のドメイン',
    );
    expect(problems({ SITES_BASE_DOMAIN: 'sites.app.example.com' })).toContain(
      '管理画面のホスト名と別のドメイン',
    );
    expect(problems({ PUBLISH_STEP_DELAY_MS: '100' })).toContain('PUBLISH_STEP_DELAY_MS');
    expect(problems({ CERT_DRIVER: 'fly' })).toContain('FLY_API_TOKEN');
    // Where customers point a domain without www. Fly.io does not issue its certificate without the IPv6 address
    expect(problems({ CERT_DRIVER: 'fly' })).toContain('DOMAIN_A_RECORDS が未設定です');
    expect(problems({ CERT_DRIVER: 'fly' })).toContain('DOMAIN_AAAA_RECORDS が未設定です');
    const swapped = problems({
      CERT_DRIVER: 'fly',
      DOMAIN_A_RECORDS: '2001:db8::10',
      DOMAIN_AAAA_RECORDS: '2001:db8::10, 203.0.113.10',
    });
    expect(swapped).toContain('DOMAIN_A_RECORDS には IPv4 の番号だけ');
    expect(swapped).toContain('DOMAIN_AAAA_RECORDS には IPv6 の番号だけ');
    expect(
      problems({
        CERT_DRIVER: 'fly',
        DOMAIN_A_RECORDS: '203.0.113.10, 203.0.113.11',
        DOMAIN_AAAA_RECORDS: '2001:db8::10',
      }),
    ).not.toContain('DOMAIN_');
    expect(problems({ CERT_DRIVER: 'on_demand', TLS_ASK_TOKEN: 'short' })).toContain(
      'TLS_ASK_TOKEN',
    );
    const ok = problems({
      SITES_BASE_DOMAIN: 'example-sites.net',
      DOMAIN_CNAME_TARGET: 'edge.example-sites.net',
      CERT_DRIVER: 'on_demand',
      TLS_ASK_TOKEN: 'x'.repeat(32),
    });
    expect(ok).not.toContain('SITES_BASE_DOMAIN');
    expect(ok).not.toContain('CERT_DRIVER');
    expect(ok).not.toContain('TLS_ASK_TOKEN');
  });

  it('契約・請求：本番は Stripe の本番鍵、ステージングはテスト鍵だけ（請求設定を混ぜない）', () => {
    const problems = (appEnv: 'staging' | 'production', env: Record<string, string>) => {
      try {
        parseConfig({
          ...base,
          APP_ENV: appEnv,
          APP_BASE_URL: 'https://app.example.com',
          ...env,
        });
        return '';
      } catch (e) {
        return (e as ConfigError).problems.join('\n');
      }
    };
    const stripe = {
      BILLING_DRIVER: 'stripe',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      STRIPE_PRICE_PERSONAL_MONTHLY: 'price_pm',
      STRIPE_PRICE_TEAM_MONTHLY: 'price_tm',
    };
    // 本番で契約を管理しない設定は拒否
    expect(problems('production', {})).toContain('BILLING_DRIVER=stripe が必要です');
    // ステージングは none（制限なし）でも起動できる
    expect(problems('staging', {})).not.toContain('BILLING_DRIVER');
    expect(problems('production', { ...stripe, STRIPE_SECRET_KEY: 'sk_test_x' })).toContain(
      '本番の鍵（sk_live_',
    );
    expect(problems('staging', { ...stripe, STRIPE_SECRET_KEY: 'sk_live_x' })).toContain(
      'テスト環境の鍵（sk_test_',
    );
    expect(problems('production', { ...stripe, STRIPE_SECRET_KEY: 'sk_live_x' })).not.toMatch(
      /STRIPE|BILLING/,
    );
    expect(problems('staging', { ...stripe, STRIPE_SECRET_KEY: 'rk_test_x' })).not.toMatch(
      /STRIPE|BILLING/,
    );
    expect(
      problems('production', {
        ...stripe,
        STRIPE_SECRET_KEY: 'sk_live_x',
        STRIPE_WEBHOOK_SECRET: 'abc',
        STRIPE_PRICE_TEAM_MONTHLY: '',
      }),
    ).toMatch(/STRIPE_WEBHOOK_SECRET[\s\S]*STRIPE_PRICE_TEAM_MONTHLY/);
    // Yearly prices, portal settings and the tax rate are optional, but not anything goes
    expect(
      problems('staging', {
        ...stripe,
        STRIPE_SECRET_KEY: 'sk_test_x',
        STRIPE_PRICE_PERSONAL_YEARLY: 'price_py',
        STRIPE_PRICE_TEAM_YEARLY: 'price_ty',
        STRIPE_PORTAL_CONFIGURATION: 'bpc_x',
        STRIPE_TAX_RATE_ID: 'txr_x',
      }),
    ).not.toMatch(/STRIPE|BILLING/);
    expect(
      problems('staging', {
        ...stripe,
        STRIPE_SECRET_KEY: 'sk_test_x',
        STRIPE_PRICE_TEAM_YEARLY: '71760',
        STRIPE_PORTAL_CONFIGURATION: 'prod_x',
      }),
    ).toMatch(/STRIPE_PRICE_TEAM_YEARLY[\s\S]*STRIPE_PORTAL_CONFIGURATION/);
    // The same price twice would sell one plan or interval at the price of another
    expect(
      problems('staging', {
        ...stripe,
        STRIPE_SECRET_KEY: 'sk_test_x',
        STRIPE_PRICE_PERSONAL_YEARLY: 'price_pm',
      }),
    ).toContain('別の価格の ID');
    // The old names are gone: a deployment that still uses them does not start
    expect(
      problems('staging', {
        BILLING_DRIVER: 'stripe',
        STRIPE_WEBHOOK_SECRET: 'whsec_x',
        STRIPE_SECRET_KEY: 'sk_test_x',
        STRIPE_PRICE_STARTER: 'price_s',
        STRIPE_PRICE_BUSINESS: 'price_b',
      }),
    ).toMatch(/STRIPE_PRICE_PERSONAL_MONTHLY[\s\S]*STRIPE_PRICE_TEAM_MONTHLY/);
    // 本番は決済サービスの本物の接続先だけ。ステージングは手元の試験用（loopback）か https
    expect(
      problems('production', {
        ...stripe,
        STRIPE_SECRET_KEY: 'sk_live_x',
        STRIPE_API_BASE: 'https://stripe-mock.example.com',
      }),
    ).toContain('STRIPE_API_BASE は https://api.stripe.com');
    expect(
      problems('staging', {
        ...stripe,
        STRIPE_SECRET_KEY: 'sk_test_x',
        STRIPE_API_BASE: 'http://127.0.0.1:12111',
      }),
    ).not.toContain('STRIPE_API_BASE');
    expect(
      problems('staging', {
        ...stripe,
        STRIPE_SECRET_KEY: 'sk_test_x',
        STRIPE_API_BASE: 'http://stripe.example.com',
      }),
    ).toContain('STRIPE_API_BASE は https://');
  });

  it('the previous encryption key must be a different one', () => {
    const [key, other] = ['k'.repeat(40), 'p'.repeat(40)];
    const problemsOf = (DATA_ENCRYPTION_KEY_PREVIOUS: string) => {
      try {
        parseConfig({
          ...base,
          APP_ENV: 'staging',
          DATA_ENCRYPTION_KEY: key,
          DATA_ENCRYPTION_KEY_PREVIOUS,
        });
        return '';
      } catch (e) {
        return (e as ConfigError).problems.join('\n');
      }
    };
    expect(problemsOf(key)).toContain('DATA_ENCRYPTION_KEY_PREVIOUS');
    expect(problemsOf('short')).toContain('DATA_ENCRYPTION_KEY_PREVIOUS');
    expect(problemsOf(other)).not.toContain('DATA_ENCRYPTION_KEY_PREVIOUS');
  });

  it('推論の接続先は https か、内部ネットワークの http だけを認める', () => {
    expect(aiBaseUrlAllowed('https://inference.example.com/v1')).toBe(true);
    expect(aiBaseUrlAllowed('http://vllm.internal:8000/v1')).toBe(true);
    expect(aiBaseUrlAllowed('http://voxigon-vllm.flycast/v1')).toBe(true);
    expect(aiBaseUrlAllowed('http://10.0.0.5:8000/v1')).toBe(true);
    expect(aiBaseUrlAllowed('http://[fdaa:0:1::3]:8000/v1')).toBe(true);
    expect(aiBaseUrlAllowed('http://inference.example.com/v1')).toBe(false);
    expect(aiBaseUrlAllowed('http://8.8.8.8/v1')).toBe(false);
    expect(aiBaseUrlAllowed('ftp://x.internal')).toBe(false);
    expect(aiBaseUrlAllowed('not a url')).toBe(false);
    expect(aiBaseUrlAllowed(undefined)).toBe(false);
  });
});
