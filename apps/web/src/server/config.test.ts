import { describe, expect, it } from 'vitest';
import { aiBaseUrlAllowed, ConfigError, parseConfig } from './config';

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
    expect(text).toContain('AI_DRIVER=openai_compatible');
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
      SMTP_URL: 'smtp://user:pass@smtp.example.com:587',
      AI_DRIVER: 'openai_compatible',
      AI_BASE_URL: 'https://inference.example.com/v1',
      AI_MODEL: 'example/model',
      AI_MODEL_REVISION: 'abc123',
      AI_API_KEY: 'k',
    });
    expect(c.APP_ENV).toBe('staging');
    expect(c.S3_FORCE_PATH_STYLE).toBe(true);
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

  it('推論の接続先は https か、内部ネットワークの http だけを認める', () => {
    expect(aiBaseUrlAllowed('https://inference.example.com/v1')).toBe(true);
    expect(aiBaseUrlAllowed('http://vllm.internal:8000/v1')).toBe(true);
    expect(aiBaseUrlAllowed('http://mirai-vllm.flycast/v1')).toBe(true);
    expect(aiBaseUrlAllowed('http://10.0.0.5:8000/v1')).toBe(true);
    expect(aiBaseUrlAllowed('http://[fdaa:0:1::3]:8000/v1')).toBe(true);
    expect(aiBaseUrlAllowed('http://inference.example.com/v1')).toBe(false);
    expect(aiBaseUrlAllowed('http://8.8.8.8/v1')).toBe(false);
    expect(aiBaseUrlAllowed('ftp://x.internal')).toBe(false);
    expect(aiBaseUrlAllowed('not a url')).toBe(false);
    expect(aiBaseUrlAllowed(undefined)).toBe(false);
  });
});
