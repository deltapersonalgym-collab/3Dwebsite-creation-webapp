import { z } from 'zod';

/**
 * 実行環境ごとの設定。値は環境変数から読み、本番の値は秘密管理に置く。
 * import時には評価せず、getConfig() の初回呼び出しで検証する（ビルド時に鍵を要求しないため）。
 */
export const APP_ENVS = ['development', 'test', 'staging', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const configSchema = z.object({
  APP_ENV: z.enum(APP_ENVS).default('development'),
  APP_BASE_URL: z.url().default('http://localhost:3000'),
  APP_VERSION: z.string().default('dev'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL は必須です'),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),

  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET は32文字以上が必要です'),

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
  MAIL_FROM: z.string().default('近未来のWordPress（仮称） <no-reply@localhost>'),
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

  /** 素材アップロードの上限（バイト） */
  UPLOAD_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(50 * 1024 * 1024),

  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(50).default(1000),
  WORKER_LEASE_MS: z.coerce.number().int().min(1000).default(30000),
});

export type AppConfig = z.infer<typeof configSchema>;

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

export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  const config = result.data;
  const problems = deploymentReadinessProblems(config);
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}

/**
 * ステージング・本番で必須サービスが設定されているかを検査する。
 * 模擬アダプター（ローカル保存など）は本番で拒否し、模擬結果を本番の実績として扱わない。
 */
export function deploymentReadinessProblems(config: AppConfig): string[] {
  const problems: string[] = [];
  const deployed = config.APP_ENV === 'staging' || config.APP_ENV === 'production';
  if (!deployed) return problems;

  if (KNOWN_INSECURE_SECRETS.has(config.SESSION_SECRET)) {
    problems.push(
      'SESSION_SECRET に例示用の値が使われています。秘密管理で固有の値を設定してください',
    );
  }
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
  if (config.MAIL_DRIVER !== 'smtp') {
    problems.push('MAIL_DRIVER=smtp が必要です（log はメールを送信しない模擬ドライバーです）');
  } else if (!config.SMTP_URL) {
    problems.push('SMTP_URL が未設定です');
  }
  return problems;
}

let cached: AppConfig | undefined;

export function getConfig(): AppConfig {
  cached ??= parseConfig(process.env);
  return cached;
}

/** テスト用：環境変数を差し替えた後に再読込する。 */
export function resetConfigForTests(): void {
  cached = undefined;
}
