import { isIP } from 'node:net';
import { z } from 'zod';
import { legalProblems } from '@/lib/legal';
import { databaseReadinessProblems } from './db/connection';

/**
 * 実行環境ごとの設定。値は環境変数から読み、本番の値は秘密管理に置く。
 * import時には評価せず、getConfig() の初回呼び出しで検証する（ビルド時に鍵を要求しないため）。
 */
export const APP_ENVS = ['development', 'test', 'staging', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

/** What a setting with commas between its values contains */
export const commaList = (value: string) =>
  value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/**
 * 推論の単価（100万トークンあたりの円）。未設定・空・空白だけの値は undefined（単価が分からない）。Number('') が
 * 0 になるため、空の値を 0（明示の無料）と取り違えないよう先に undefined にする（P1-A-002）
 */
const priceYenPerMTok = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.coerce.number().min(0).optional(),
);

/**
 * AI_REQUEST_EXTRA で足せる名前。思考の制御と標本の取り方だけ（出力の量・数・形式・宛先を変える名前は入れない：
 * max_tokens・max_completion_tokens・n・stream・response_format・model・messages・tools など）
 */
export const AI_REQUEST_EXTRA_KEYS = [
  'chat_template_kwargs',
  'reasoning_effort',
  'reasoning',
  'top_p',
  'top_k',
  'min_p',
  'presence_penalty',
  'frequency_penalty',
  'repetition_penalty',
  'seed',
] as const;

const optionalString = z.string().trim().optional();

/**
 * Database settings. Kept apart from the rest so that `db:doctor` can check a database before the
 * other secrets exist.
 */
const databaseSchema = z.object({
  APP_ENV: z.enum(APP_ENVS).default('development'),
  /** The app's connection. Neon: the pooled one (host with -pooler), role voxigon_app */
  DATABASE_URL: z.string('DATABASE_URL は必須です').trim().min(1, 'DATABASE_URL は必須です'),
  /** Migrations and maintenance. Neon: the direct one, role voxigon_owner. Default: DATABASE_URL */
  DATABASE_DIRECT_URL: optionalString,
  /** Connections per process (web and worker each have their own pool) */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(500).default(10),
  /** Time to connect, and to wait for a free connection when the pool is full */
  DATABASE_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
  /** How long connecting is retried while the database is waking up or restarting (0: no retry) */
  DATABASE_CONNECT_RETRY_MS: z.coerce.number().int().min(0).max(60_000).default(10_000),
  /** An unused connection is closed after this time (0: never) */
  DATABASE_IDLE_TIMEOUT_MS: z.coerce.number().int().min(0).default(30_000),
  /** A connection is replaced after this time (0: never) */
  DATABASE_MAX_LIFETIME_SECONDS: z.coerce.number().int().min(0).default(1_800),
  /** TCP keep-alive starts after this much silence (0: off) */
  DATABASE_KEEPALIVE_MS: z.coerce.number().int().min(0).default(10_000),
  /** Shown in pg_stat_activity as <name>-web, <name>-worker, ... */
  DATABASE_APPLICATION_NAME: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,40}$/, 'DATABASE_APPLICATION_NAME は英数字と . _ - の40文字までです')
    .default('voxigon'),
  /** Longest statement in the web process and in the worker (0: no limit) */
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(30_000),
  DATABASE_WORKER_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(300_000),
});

const configSchema = databaseSchema.extend({
  APP_BASE_URL: z
    .url('APP_BASE_URL は https:// から始まる URL にしてください')
    .default('http://localhost:3000'),
  APP_VERSION: z.string().default('dev'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  SESSION_SECRET: z
    .string('SESSION_SECRET は必須です（32文字以上）')
    .min(32, 'SESSION_SECRET は32文字以上が必要です'),
  /**
   * 保存する秘密（CRM 連携の署名鍵・検索データの接続情報など）の暗号化と、資料のダウンロードURLの署名に使う鍵。
   * ステージング・本番では必須（秘密管理で設定）。開発・試験では SESSION_SECRET から作る
   */
  DATA_ENCRYPTION_KEY: z.string().min(32, 'DATA_ENCRYPTION_KEY は32文字以上が必要です').optional(),
  /** The key that DATA_ENCRYPTION_KEY replaced. Set only while the key is being changed (docs/OPERATIONS.md) */
  DATA_ENCRYPTION_KEY_PREVIOUS: z
    .string()
    .min(32, 'DATA_ENCRYPTION_KEY_PREVIOUS は32文字以上が必要です')
    .optional(),

  /** A login ends after this many hours without use (default 14 days) … */
  SESSION_IDLE_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 90)
    .default(24 * 14),
  /** … and after this many hours in any case (default 30 days). Both also apply to logins that already exist */
  SESSION_MAX_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 365)
    .default(24 * 30),
  /** Operators need two-factor login for /ops. Default: on in production (operatorsNeedTwoFactor()) */
  OPS_REQUIRE_TWO_FACTOR: booleanString.optional(),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('.data/storage'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: booleanString.default(false),

  /** log: 送信せず記録のみ（開発・試験）。smtp: 実送信 */
  MAIL_DRIVER: z.enum(['log', 'smtp']).default('log'),
  MAIL_FROM: z.string().default('voxigon <no-reply@localhost>'),
  SMTP_URL: z.string().optional(),

  /**
   * 利用者のIPを読むヘッダー（回数制限に使う）。x-forwarded-for は右端（直前のプロキシが付けた値）を採用し、
   * 利用者が送った偽の値を使わない。Fly.io では fly-client-ip を指定する。
   */
  CLIENT_IP_HEADER: z
    .string()
    .regex(/^[a-z0-9-]+$/i)
    .default('x-forwarded-for')
    .transform((v) => v.toLowerCase()),

  /**
   * 管理画面の Content-Security-Policy。enforce: 反する読み込みを止める。report-only: 止めずに記録だけする
   * （初回の配備で確かめるため）。値は proxy.ts が環境変数から直接読む（server/security-headers.ts）
   */
  CSP_MODE: z.enum(['enforce', 'report-only']).default('enforce'),
  /** ブラウザに HTTPS だけで開かせる期間（秒）。APP_BASE_URL が https のときだけ送る。0 は取り消し */
  HSTS_MAX_AGE: z.coerce.number().int().min(0).max(63_072_000).default(31_536_000),
  /** 管理画面のドメインとその全サブドメインを HTTPS に限り、ブラウザの一覧（preload）への登録に同意する */
  HSTS_PRELOAD: booleanString.default(false),

  /** 素材アップロードの上限（バイト） */
  UPLOAD_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(50 * 1024 * 1024),

  /**
   * 顧客サイト生成の推論。simulated: 規則で応答する模擬（開発・試験のみ。結果は「模擬」と記録）、
   * openai_compatible: OpenAI 互換の chat/completions API（vLLM・推論サービス等）、
   * none: the product has no AI. No screen, price list or legal text mentions it
   */
  AI_DRIVER: z.enum(['none', 'simulated', 'openai_compatible']).default('simulated'),
  AI_BASE_URL: z.string().optional(),
  AI_API_KEY: z.string().optional(),
  /** モデルID（例 Qwen/Qwen3-Coder-30B-A3B-Instruct）と revision（再現性のため本番は必須） */
  AI_MODEL: z.string().optional(),
  AI_MODEL_REVISION: z.string().optional(),
  /** 応答形式の指定。json_schema は vLLM 等の構造化出力、json_object は JSON モード、none は指定なし */
  AI_RESPONSE_FORMAT: z.enum(['json_schema', 'json_object', 'none']).default('json_object'),
  /**
   * 推論1回の記録の ID（ai_run_calls.id）を送る要求の見出しの名前（P1-D13-5。推論サービスの利用の記録との照合に
   * 使う）。空にすると送らない。推論サービスが記録する見出しの名前に合わせる
   */
  AI_CLIENT_REQUEST_ID_HEADER: z
    .string()
    .regex(/^[A-Za-z0-9-]*$/)
    .default('X-Client-Request-Id'),
  /**
   * 推論の要求に足す項目（JSON のオブジェクト。P1）。思考（thinking）を切るなど、モデル・推論サービスごとの指定に使う
   * （例 {"chat_template_kwargs":{"enable_thinking":false}}）。原価の見込み（出力の上限）と検証を崩さないよう、
   * 名前は AI_REQUEST_EXTRA_KEYS のものだけを認める（model・messages・max_tokens・stream などは上書きできない）
   */
  AI_REQUEST_EXTRA: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v?.trim()) return undefined;
      let parsed: unknown;
      try {
        parsed = JSON.parse(v);
      } catch {
        ctx.addIssue({
          code: 'custom',
          message: 'AI_REQUEST_EXTRA は JSON のオブジェクトで書いてください',
        });
        return z.NEVER;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        ctx.addIssue({
          code: 'custom',
          message: 'AI_REQUEST_EXTRA は JSON のオブジェクトで書いてください',
        });
        return z.NEVER;
      }
      const bad = Object.keys(parsed).filter(
        (k) => !(AI_REQUEST_EXTRA_KEYS as readonly string[]).includes(k),
      );
      if (bad.length) {
        ctx.addIssue({
          code: 'custom',
          message: `AI_REQUEST_EXTRA に使えない名前：${bad.join(', ')}（使える名前：${AI_REQUEST_EXTRA_KEYS.join(', ')}）`,
        });
        return z.NEVER;
      }
      return parsed as Record<string, unknown>;
    }),
  // 1回の推論の時間切れ。Node の fetch（undici）は応答の頭を 300 秒（headersTimeout）で打ち切り「fetch failed」に
  // なるため、それより長い値は効かない（P1 の手元の実モデルの評価で見つけた）。長い生成は推論を分けるか、P2 で
  // ストリーミングに対応してから上げる
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(290_000).default(120_000),
  /**
   * 生成の手順。p0＝監査済みの手順（1回の推論で設計案・サイト全体の概要で部分修正）、p1＝構造化した計画と
   * ページごとの文章・対象だけの文脈と使える操作の一覧（P1）。実モデルでの改善の証跡が揃うまで既定は p0
   */
  AI_PIPELINE: z.enum(['p0', 'p1']).default('p0'),
  /**
   * How a whole site is made from a request. `design`: the AI chooses a look, a color and what the 3D shows, then
   * writes all pages at once (ai/design). `pipeline`: the draft of AI_PIPELINE, kept for the evaluation (T-183).
   */
  AI_DRAFT: z.enum(['design', 'pipeline']).default('design'),
  /**
   * 描画の確認と修正（P1。AI_PIPELINE=p1 の初稿だけ）。検証済みの初稿を公開ページと同じ描画で PC・スマホの
   * 大きさに描き、見出し・ボタンの折り返しなどの測れる欠陥を部品単位で直す。ワーカーに Chromium が要る
   * （本番のワーカーの像に入れるのは P2）。改善の証跡が揃うまで既定は off
   */
  AI_RENDER_REVIEW: z.enum(['off', 'on']).default('off'),
  /**
   * 描画の確認と修正の段の時間の上限（ms）。最初の描画・修正の推論・描き直しを 1 つの期限で数え、期限が来たら
   * 進行中の描画・推論を止めて、最良の検証済みの候補（少なくとも検証済みの初稿）を保存する（P1-A-005）
   */
  AI_RENDER_REVIEW_MS: z.coerce.number().int().min(100).max(600_000).default(90_000),
  /** P1 の初稿で同時に送るページの文章の推論の数（推論サービスが並行に処理できる数に合わせる） */
  AI_P1_PAGE_CONCURRENCY: z.coerce.number().int().min(1).max(6).default(3),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(32_000).default(6000),
  AI_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.2),
  /**
   * 原価計算の単価（100万トークンあたりの円）。自前配信は GPU 費用から換算した値。未設定・空の値は「単価が
   * 分からない」で、0 とは扱わない（0 は明示の無料）。実推論（openai_compatible）は入力・出力の両方が決まって
   * いなければ推論を始めない（P1-A-002）
   */
  AI_PRICE_INPUT_YEN_PER_MTOK: priceYenPerMTok,
  AI_PRICE_OUTPUT_YEN_PER_MTOK: priceYenPerMTok,
  /** 組織ごとの月間上限（円）の既定値。組織に個別の上限があればそちらを使う */
  AI_MONTHLY_BUDGET_YEN: z.coerce.number().int().min(0).default(3000),
  /** false で新しいAI依頼を受け付けない（推論の障害・費用の異常時に運営者が止める）。手動の編集は続けられる */
  AI_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** 模擬の応答待ち（ミリ秒）。画面で待機中の表示を確認するため */
  AI_SIM_LATENCY_MS: z.coerce.number().int().min(0).max(60_000).default(400),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(50).default(1000),
  WORKER_LEASE_MS: z.coerce.number().int().min(1000).default(30000),
  /** 設定するとワーカーが GET /health に応答する（配備先の稼働確認・E2E の起動待ち） */
  WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).optional(),

  // --- 公開（M05） ---
  /**
   * 公開サイトのサブドメインの親（<サブドメイン>.<SITES_BASE_DOMAIN>）。管理画面と Cookie を共有しないよう、
   * 本番は管理画面とは別の登録ドメインにする（例：管理画面 app.example.jp、公開 example-sites.jp）
   */
  SITES_BASE_DOMAIN: z
    .string()
    .regex(
      /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
      'SITES_BASE_DOMAIN はドメイン名だけにしてください（https:// や / を付けません）',
    )
    .default('sites.localhost'),
  /** 管理画面として扱う追加のホスト名（カンマ区切り。配備先の既定ホスト名など） */
  APP_EXTRA_HOSTS: z.string().default(''),
  /** 公開版の実行ファイル（scripts/build-site-runtime.mjs の出力先） */
  SITE_RUNTIME_DIR: z.string().default('dist/site-runtime'),
  /**
   * The typefaces of the sites, packed by scripts/build-site-fonts.ts. Without it a production server looks in
   * dist/fonts, and a development server reads the npm packages.
   */
  FONTS_DIR: z.string().optional(),
  PUBLISH_TIMEOUT_MS: z.coerce.number().int().min(10_000).max(3_600_000).default(300_000),
  /** 試験用：公開ビルドの各ページの間で待つ（ミリ秒）。中断の試験に使う。ステージング・本番では 0 */
  PUBLISH_STEP_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(0),
  /** ホスト名→公開版の対応を覚えておく時間（ミリ秒）。公開・復元はこの時間内に全台へ反映される */
  PUBLIC_HOST_CACHE_MS: z.coerce.number().int().min(0).max(60_000).default(2000),
  /** 所有確認に使う DNS サーバー（カンマ区切りの ip または ip:port）。未設定は OS の設定 */
  DNS_SERVERS: z.string().optional(),
  /**
   * 独自ドメインの設定案内に表示する向き先（CNAME）。未設定ならサイトのサブドメイン（<sub>.<SITES_BASE_DOMAIN>）を
   * 案内する（*.SITES_BASE_DOMAIN は配信先を向いているため）。apex 用の A / AAAA はカンマ区切り
   */
  DOMAIN_CNAME_TARGET: z.string().optional(),
  DOMAIN_A_RECORDS: z.string().default(''),
  DOMAIN_AAAA_RECORDS: z.string().default(''),
  /**
   * 独自ドメインの証明書。simulated: 発行したものとして扱う模擬（開発・試験のみ）、
   * fly: Fly.io の証明書API、on_demand: 前段のプロキシ（Caddy 等）がアクセス時に発行（許可確認API を使う）
   */
  CERT_DRIVER: z.enum(['simulated', 'fly', 'on_demand']).default('simulated'),
  FLY_API_TOKEN: z.string().optional(),
  FLY_APP_NAME: z.string().optional(),
  FLY_API_URL: z.url().default('https://api.machines.dev'),
  /** on_demand の許可確認API（/api/internal/tls/ask）に必要な合言葉 */
  TLS_ASK_TOKEN: z.string().optional(),

  /**
   * 検索データ（Google Search Console）の接続（M06）。none: 接続しない、
   * simulated: 模擬データ（開発・試験のみ。実績として表示しない）、google: Google の OAuth と API。
   * 未設定なら開発・試験は simulated、ステージング・本番は none
   */
  SEARCH_CONSOLE_DRIVER: z.enum(['none', 'simulated', 'google']).optional(),
  GOOGLE_OAUTH_CLIENT_ID: z.string().optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().optional(),
  /** 試験で模擬のサーバーに向けるときだけ変える */
  GOOGLE_OAUTH_AUTH_URL: z.url().default('https://accounts.google.com/o/oauth2/v2/auth'),
  GOOGLE_OAUTH_TOKEN_URL: z.url().default('https://oauth2.googleapis.com/token'),
  GOOGLE_OAUTH_REVOKE_URL: z.url().default('https://oauth2.googleapis.com/revoke'),
  GOOGLE_SEARCH_CONSOLE_API: z.url().default('https://www.googleapis.com/webmasters/v3'),

  /** 公式の拡張「HubSpot に問い合わせを登録」の送り先（M07）。試験で模擬のサーバーに向けるときだけ変える */
  HUBSPOT_FORMS_API_URL: z.url().default('https://api.hsforms.com'),

  // --- 契約・請求（M08） ---
  /**
   * none: 契約を管理しない（開発・試験・決済を設定しないステージング。全組織が制限なし）、
   * stripe: 決済サービス（Stripe）で申込・請求し、プランの上限を適用する。本番は stripe が必須
   */
  BILLING_DRIVER: z.enum(['none', 'stripe']).default('none'),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  /**
   * 有料プランの価格（Stripe の Price ID。金額・税の扱いは決済サービス側を正とする）。`billing setup` prints them.
   * Yearly prices are optional: a plan without one is offered monthly only.
   */
  STRIPE_PRICE_PERSONAL_MONTHLY: z.string().optional(),
  STRIPE_PRICE_PERSONAL_YEARLY: z.string().optional(),
  STRIPE_PRICE_TEAM_MONTHLY: z.string().optional(),
  STRIPE_PRICE_TEAM_YEARLY: z.string().optional(),
  /** Customer portal settings (bpc_). Unset: the default settings saved in the Stripe Dashboard */
  STRIPE_PORTAL_CONFIGURATION: z.string().optional(),
  /** Inclusive tax rate (txr_) for new subscriptions, so that invoices show the consumption tax. Unset: none */
  STRIPE_TAX_RATE_ID: z.string().optional(),
  /** 試験で試験用の決済サービスに向けるときだけ変える（本番は既定値のみ） */
  STRIPE_API_BASE: z.url().default('https://api.stripe.com'),
  /** 支払いに失敗してから、公開・AI・追加を止めるまでの猶予（日） */
  BILLING_GRACE_DAYS: z.coerce.number().int().min(0).max(60).default(7),
  /** 契約が終わってからデータを削除するまでの保持期間（日） */
  BILLING_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  /** Days until an Enterprise inquiry is deleted, whatever became of it */
  SALES_INQUIRY_RETENTION_DAYS: z.coerce.number().int().min(30).max(1095).default(365),
  /** 組織の削除を申請してから実際に削除するまでの猶予（日。その間は所有者が取り消せる。M09） */
  ORG_DELETION_GRACE_DAYS: z.coerce.number().int().min(0).max(90).default(7),
  /** データの書き出しの1ファイル（ZIP）の目安の大きさ（MB）と、ダウンロードできる期間（日）（M09） */
  ORG_EXPORT_PART_MB: z.coerce.number().int().min(1).max(1024).default(50),
  ORG_EXPORT_RETENTION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  /**
   * 終わったジョブの記録と、送信済みのメール（本文を含む）を残す日数。毎日の掃除（system.maintenance）で消す。0 は消さない。
   * ジョブの記録は、同じ処理が2回動くのを防ぐ役目もあり、月に1回だけ動くものがあるため、35日より短くできない
   */
  JOB_RETENTION_DAYS: z.coerce
    .number()
    .int()
    .refine((n) => n === 0 || n >= 35, '0（消さない）か35以上にしてください')
    .default(90),
  EMAIL_RETENTION_DAYS: z.coerce.number().int().min(0).default(90),
  /**
   * 全組織の AI 原価の月間上限（円）。超えたら新しい AI 依頼を止め、運営者に知らせる（推論費の暴走を防ぐ）。
   * 未設定は上限なし（組織ごとの上限だけ）
   */
  AI_PLATFORM_MONTHLY_BUDGET_YEN: z.coerce.number().int().min(0).optional(),
  /**
   * 利用者1人あたりの月間の無料の AI の枠（円。推論の原価）。有料の契約のない組織での AI の利用は、
   * 組織をいくつ作っても・加わっても、この1つの枠から引く（D-13）。月の区切りは Asia/Tokyo。
   * 未設定は 0（無料の AI なし。上限なしにはしない）。本番の金額は P1 の原価・品質の計測の後に製品責任者が決める
   */
  AI_FREE_ALLOWANCE_YEN: z.coerce.number().int().min(0).optional(),
  /**
   * 無料の枠の1回の AI の依頼が使える上限（円。再試行を含む）。受付の時にこの額を確保し、推論の前に超えないことを
   * 確かめ、終わったら実際の原価で精算して残りを戻す（D-13、再監査の指摘 3）。未設定は AI_FREE_ALLOWANCE_YEN と同じ
   * （1回で枠を超えない）。枠より大きい値は枠に切り詰める。本番の値は P1 の原価の計測の後に決める
   */
  AI_FREE_RUN_MAX_YEN: z.coerce.number().int().min(1).optional(),
  /** Who runs voxigon, for the public legal pages (lib/legal.ts). Production does not start without them */
  LEGAL_SELLER: optionalString,
  LEGAL_REPRESENTATIVE: optionalString,
  LEGAL_ADDRESS: optionalString,
  LEGAL_PHONE: optionalString,
  LEGAL_EMAIL: optionalString,
  /** The companies that process personal data: "hosting=Example Cloud, Inc. (US); database=…" */
  LEGAL_PROCESSORS: optionalString,
});

export type AppConfig = z.infer<typeof configSchema>;
export type DatabaseConfig = z.infer<typeof databaseSchema>;

export const operatorsNeedTwoFactor = (
  c: Pick<AppConfig, 'OPS_REQUIRE_TWO_FACTOR' | 'APP_ENV'>,
): boolean => c.OPS_REQUIRE_TWO_FACTOR ?? c.APP_ENV === 'production';

/** 例示用・開発用の値。本番・ステージングで使われていないことを起動時に検査する。 */
const KNOWN_INSECURE_SECRETS = new Set([
  'dev-only-change-me-0123456789abcdef0123456789',
  'test-only-secret-0123456789abcdef0123456789',
]);

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`設定に問題があります:\n- ${problems.join('\n- ')}`);
    this.name = 'ConfigError';
  }
}

type Env = Record<string, string | undefined>;

/** Every setting there is */
export const SETTING_NAMES: readonly string[] = Object.keys(configSchema.shape);

/**
 * An empty value counts as unset: clearing a field in a secret manager often leaves one behind, and as a number it
 * would be 0. Only for this name does it say something (AI_CLIENT_REQUEST_ID_HEADER above)
 */
const filledIn = (env: Env): Env =>
  Object.fromEntries(
    Object.entries(env).filter(
      ([name, value]) => value?.trim() || name === 'AI_CLIENT_REQUEST_ID_HEADER',
    ),
  );

/** The values, or for each setting that is wrong in itself what is wrong with it */
function read<T extends z.ZodType>(schema: T, env: Env) {
  const { data, error } = schema.safeParse(env, { error: z.locales.ja().localeError });
  const wrong = new Map<string, string>();
  for (const { path, message } of error?.issues ?? []) {
    const name = path.join('.');
    if (!wrong.has(name)) wrong.set(name, message.includes(name) ? message : `${name}：${message}`);
  }
  return error ? { wrong } : { config: data as z.infer<T> };
}

/** Only the database settings, without the readiness checks (the caller reports those) */
export function parseDatabaseConfig(env: Env): DatabaseConfig {
  const { config, wrong } = read(databaseSchema, filledIn(env));
  if (!config) throw new ConfigError([...wrong.values()]);
  return config;
}

/**
 * `fly storage create` sets the keys of the bucket on the app under these names. They count where ours are not set, so
 * nobody has to copy the keys by hand.
 */
const STORAGE_NAMES = {
  S3_BUCKET: 'BUCKET_NAME',
  S3_ENDPOINT: 'AWS_ENDPOINT_URL_S3',
  S3_ACCESS_KEY_ID: 'AWS_ACCESS_KEY_ID',
  S3_SECRET_ACCESS_KEY: 'AWS_SECRET_ACCESS_KEY',
} as const;

function withStorageNames(env: Env): Env {
  // All or none: half of the one and half of the other would be the wrong key for the bucket
  if (Object.keys(STORAGE_NAMES).some((name) => env[name])) return env;
  return {
    ...env,
    ...Object.fromEntries(
      Object.entries(STORAGE_NAMES).map(([ours, theirs]) => [ours, env[theirs]]),
    ),
  };
}

export function parseConfig(env: Env): AppConfig {
  const { config, problems } = inspectConfig(env);
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}

/** The settings and what keeps the app from starting with them. For `doctor`, which goes on with what is there */
export function inspectConfig(env: Env): { config: AppConfig; problems: string[] } {
  const values = withStorageNames(filledIn(env));
  const { config, wrong } = read(configSchema, values);
  if (config) return { config, problems: deploymentReadinessProblems(config) };
  // Name everything that is missing in one go. What follows from the wrong values themselves is left out
  const without = Object.fromEntries([...wrong.keys()].map((name) => [name, STAND_IN[name]]));
  const rest = read(configSchema, { ...values, ...without }).config;
  const others = rest ? deploymentReadinessProblems(rest) : [];
  const names = [...wrong.keys()];
  throw new ConfigError([
    ...wrong.values(),
    ...others.filter((problem) => !names.some((name) => problem.includes(name))),
  ]);
}

/** For the settings without a default, while the others are looked at */
const STAND_IN: Env = {
  DATABASE_URL: 'postgres://localhost/unset',
  SESSION_SECRET: 'unset'.repeat(8),
};

/**
 * ステージング・本番で必須サービスが設定されているかを検査する。
 * 模擬アダプター（ローカル保存など）は本番で拒否し、模擬結果を本番の実績として扱わない。
 */
export function deploymentReadinessProblems(config: AppConfig): string[] {
  const problems: string[] = [];
  const deployed = config.APP_ENV === 'staging' || config.APP_ENV === 'production';
  if (!deployed) return problems;

  problems.push(...databaseReadinessProblems(config));
  if (KNOWN_INSECURE_SECRETS.has(config.SESSION_SECRET)) {
    problems.push(
      'SESSION_SECRET に例示用の値が使われています。秘密管理で固有の値を設定してください',
    );
  }
  if (!config.DATA_ENCRYPTION_KEY) {
    problems.push('DATA_ENCRYPTION_KEY が未設定です（保存する連携の秘密の暗号化に使います）');
  } else if (
    config.DATA_ENCRYPTION_KEY === config.SESSION_SECRET ||
    KNOWN_INSECURE_SECRETS.has(config.DATA_ENCRYPTION_KEY)
  ) {
    problems.push('DATA_ENCRYPTION_KEY には SESSION_SECRET と別の固有の値を設定してください');
  }
  if (
    config.DATA_ENCRYPTION_KEY_PREVIOUS &&
    config.DATA_ENCRYPTION_KEY_PREVIOUS === config.DATA_ENCRYPTION_KEY
  )
    problems.push(
      'DATA_ENCRYPTION_KEY_PREVIOUS には入れ替える前の鍵を設定してください（今の鍵と同じ値です）',
    );
  if (!config.APP_BASE_URL.startsWith('https://')) {
    problems.push('APP_BASE_URL は https:// で始まる必要があります');
  }
  if (config.STORAGE_DRIVER !== 's3') {
    problems.push(
      'STORAGE_DRIVER=s3 が必要です（ローカル保存はステージング・本番で使用できません）',
    );
  } else {
    for (const key of ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
      if (!config[key]) problems.push(`${key} が未設定です`);
    }
  }
  if (config.AI_DRIVER === 'simulated') {
    problems.push(
      'AI_DRIVER=simulated は使えません（規則で応答する模擬です）。openai_compatible か、AI を付けないときは none にしてください',
    );
  } else if (config.AI_DRIVER === 'openai_compatible') {
    if (!aiBaseUrlAllowed(config.AI_BASE_URL))
      problems.push(
        'AI_BASE_URL は https://、または内部ネットワーク（*.internal・*.flycast・プライベートIP）の http:// にしてください',
      );
    if (!config.AI_MODEL) problems.push('AI_MODEL が未設定です');
    if (!config.AI_MODEL_REVISION)
      problems.push('AI_MODEL_REVISION が未設定です（評価と本番で同じ版を使うため）');
    if (!config.AI_API_KEY) problems.push('AI_API_KEY が未設定です');
    for (const key of ['AI_PRICE_INPUT_YEN_PER_MTOK', 'AI_PRICE_OUTPUT_YEN_PER_MTOK'] as const)
      if (config[key] === undefined)
        problems.push(
          `${key} が未設定です（推論の原価を記録するため。無料の推論は 0 を明示してください）`,
        );
  }
  const appHost = new URL(config.APP_BASE_URL).hostname;
  const base = config.SITES_BASE_DOMAIN;
  if (base.endsWith('.localhost') || base === 'localhost') {
    problems.push(
      'SITES_BASE_DOMAIN に公開用のドメインを設定してください（localhost は開発用です）',
    );
  } else if (appHost === base || appHost.endsWith(`.${base}`) || base.endsWith(`.${appHost}`)) {
    problems.push(
      'SITES_BASE_DOMAIN は管理画面のホスト名と別のドメインにしてください（公開サイトと Cookie を共有しないため）',
    );
  }
  if (config.PUBLISH_STEP_DELAY_MS > 0) {
    problems.push('PUBLISH_STEP_DELAY_MS は試験用です。ステージング・本番では 0 にしてください');
  }
  if (config.CERT_DRIVER === 'simulated') {
    problems.push(
      'CERT_DRIVER=fly または on_demand が必要です（simulated は証明書を発行しない模擬です）',
    );
  } else if (config.CERT_DRIVER === 'fly') {
    if (!config.FLY_API_TOKEN) problems.push('FLY_API_TOKEN が未設定です');
    if (!config.FLY_APP_NAME) problems.push('FLY_APP_NAME が未設定です');
    // Without them a customer cannot connect a domain without www, and Fly.io checks the IPv6 address
    for (const [key, family] of [
      ['DOMAIN_A_RECORDS', 4],
      ['DOMAIN_AAAA_RECORDS', 6],
    ] as const) {
      const addresses = commaList(config[key]);
      if (addresses.length === 0)
        problems.push(`${key} が未設定です（fly ips list が示す v${family} の番号）`);
      else if (addresses.some((address) => isIP(address) !== family))
        problems.push(`${key} には IPv${family} の番号だけを、カンマで区切って書いてください`);
    }
  } else if (!config.TLS_ASK_TOKEN || config.TLS_ASK_TOKEN.length < 24) {
    problems.push('TLS_ASK_TOKEN（24文字以上）が未設定です');
  }
  if (config.MAIL_DRIVER !== 'smtp') {
    problems.push('MAIL_DRIVER=smtp が必要です（log はメールを送信しない模擬ドライバーです）');
  } else {
    if (!config.SMTP_URL) problems.push('SMTP_URL が未設定です');
    if (!senderDomain(config.MAIL_FROM))
      problems.push(
        'MAIL_FROM に送信元のアドレスを設定してください（例：voxigon <no-reply@mail.example.jp>。メールの事業者で確認したドメインのもの）',
      );
  }
  // 検索データの接続は任意（none なら成果画面に「未接続」と出す）。模擬は使わせない
  if (config.SEARCH_CONSOLE_DRIVER === 'simulated') {
    problems.push(
      'SEARCH_CONSOLE_DRIVER=simulated は使えません（模擬データです）。google または none にしてください',
    );
  } else if (config.SEARCH_CONSOLE_DRIVER === 'google') {
    if (!config.GOOGLE_OAUTH_CLIENT_ID) problems.push('GOOGLE_OAUTH_CLIENT_ID が未設定です');
    if (!config.GOOGLE_OAUTH_CLIENT_SECRET)
      problems.push('GOOGLE_OAUTH_CLIENT_SECRET が未設定です');
    for (const key of [
      'GOOGLE_OAUTH_AUTH_URL',
      'GOOGLE_OAUTH_TOKEN_URL',
      'GOOGLE_OAUTH_REVOKE_URL',
      'GOOGLE_SEARCH_CONSOLE_API',
    ] as const) {
      if (!config[key].startsWith('https://'))
        problems.push(`${key} は https:// で始まる必要があります`);
    }
  }
  if (!config.HUBSPOT_FORMS_API_URL.startsWith('https://'))
    problems.push('HUBSPOT_FORMS_API_URL は https:// で始まる必要があります');
  problems.push(...billingReadinessProblems(config));
  if (config.APP_ENV === 'production') problems.push(...legalProblems(config));
  return problems;
}

/**
 * 契約・請求の設定。本番は Stripe の本番鍵、ステージングはテスト鍵だけを受け付け、
 * 開発・ステージング・本番の請求設定を混ぜない（ステージングから実際に請求しない）。
 */
function billingReadinessProblems(config: AppConfig): string[] {
  const problems: string[] = [];
  const production = config.APP_ENV === 'production';
  if (config.BILLING_DRIVER === 'none') {
    if (production)
      problems.push(
        'BILLING_DRIVER=stripe が必要です（none は契約を管理せず、全組織を制限なしで扱います）',
      );
    return problems;
  }
  const key = config.STRIPE_SECRET_KEY ?? '';
  const live = /^(sk|rk)_live_/.test(key);
  const test = /^(sk|rk)_test_/.test(key);
  if (!key) problems.push('STRIPE_SECRET_KEY が未設定です');
  else if (production && !live)
    problems.push('本番の STRIPE_SECRET_KEY には本番の鍵（sk_live_ / rk_live_）を設定してください');
  else if (!production && !test)
    problems.push(
      'ステージングの STRIPE_SECRET_KEY にはテスト環境の鍵（sk_test_ / rk_test_）を設定してください（実際に請求しないため）',
    );
  if (!config.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_'))
    problems.push('STRIPE_WEBHOOK_SECRET（whsec_ で始まる値）が未設定です');
  for (const k of ['STRIPE_PRICE_PERSONAL_MONTHLY', 'STRIPE_PRICE_TEAM_MONTHLY'] as const) {
    if (!config[k]?.startsWith('price_')) problems.push(`${k}（price_ で始まる ID）が未設定です`);
  }
  for (const [k, prefix] of [
    ['STRIPE_PRICE_PERSONAL_YEARLY', 'price_'],
    ['STRIPE_PRICE_TEAM_YEARLY', 'price_'],
    ['STRIPE_PORTAL_CONFIGURATION', 'bpc_'],
    ['STRIPE_TAX_RATE_ID', 'txr_'],
  ] as const) {
    if (config[k] && !config[k].startsWith(prefix))
      problems.push(`${k} は ${prefix} で始まる ID にしてください（使わないときは空にします）`);
  }
  // The same ID twice would sell one plan or interval at the price of another
  const ids = [
    config.STRIPE_PRICE_PERSONAL_MONTHLY,
    config.STRIPE_PRICE_PERSONAL_YEARLY,
    config.STRIPE_PRICE_TEAM_MONTHLY,
    config.STRIPE_PRICE_TEAM_YEARLY,
  ].filter(Boolean);
  if (new Set(ids).size !== ids.length)
    problems.push('STRIPE_PRICE_… には、プランと期間ごとに別の価格の ID を設定してください');
  const base = new URL(config.STRIPE_API_BASE);
  if (production && config.STRIPE_API_BASE.replace(/\/$/, '') !== 'https://api.stripe.com') {
    problems.push('本番の STRIPE_API_BASE は https://api.stripe.com にしてください');
  } else if (
    !production &&
    base.protocol !== 'https:' &&
    !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)
  ) {
    // 手元でのステージング相当の確認だけ、同じ機械の試験用の決済サービスを http で使える
    problems.push('STRIPE_API_BASE は https:// で始まる必要があります');
  }
  return problems;
}

/** The domain that mails are sent from. null: `MAIL_FROM` has no address, or one that nobody can receive answers at */
export function senderDomain(from: string): string | null {
  const domain = /@([a-z0-9.-]+\.[a-z]{2,})>?\s*$/i.exec(from.trim())?.[1]?.toLowerCase();
  return domain && !/(^|\.)example\.(com|net|org|jp)$/.test(domain) ? domain : null;
}

/** 検索データの接続方式（未設定なら開発・試験は模擬、ステージング・本番は接続しない） */
export function searchConsoleDriver(
  config: AppConfig = getConfig(),
): 'none' | 'simulated' | 'google' {
  if (config.SEARCH_CONSOLE_DRIVER) return config.SEARCH_CONSOLE_DRIVER;
  return config.APP_ENV === 'development' || config.APP_ENV === 'test' ? 'simulated' : 'none';
}

/**
 * 推論の接続先。公開ネットワーク越しは https に限る。自前配信（vLLM 等）を配備先の
 * 内部ネットワーク（暗号化された私設網）で呼ぶ場合に限り http を認める。
 */
export function aiBaseUrlAllowed(raw: string | undefined): boolean {
  if (!raw) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  if (url.protocol !== 'http:') return false;
  const h = url.hostname.replace(/^\[|\]$/g, '');
  return (
    h.endsWith('.internal') ||
    h.endsWith('.flycast') ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^f[cd][0-9a-f]{2}:/i.test(h)
  );
}

let cached: AppConfig | undefined;

export function getConfig(): AppConfig {
  cached ??= parseConfig(process.env);
  return cached;
}

/** Whether the product has AI at all. `AI_ENABLED` only pauses it: screens then still show it */
export const hasAi = (config: Pick<AppConfig, 'AI_DRIVER'> = getConfig()): boolean =>
  config.AI_DRIVER !== 'none';

/** テスト用：環境変数を差し替えた後に再読込する。 */
export function resetConfigForTests(): void {
  cached = undefined;
}
