import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig, parseDatabaseConfig } from '../config';
import {
  databaseReadinessProblems,
  describeConnection,
  directDatabaseUrl,
  maskConnection,
  normalizeConnectionString,
} from './connection';

const POOLED =
  'postgresql://voxigon_app:s3cret@ep-cool-darkness-a1b2c3d4-pooler.ap-southeast-1.aws.neon.tech/voxigon?sslmode=require&channel_binding=require';
const DIRECT =
  'postgresql://voxigon_owner:s3cret@ep-cool-darkness-a1b2c3d4.ap-southeast-1.aws.neon.tech/voxigon?sslmode=require&channel_binding=require';

describe('describeConnection', () => {
  it('recognizes pooled and direct Neon hosts, with and without a cell in the name', () => {
    expect(describeConnection(POOLED)).toMatchObject({
      neon: { endpoint: 'ep-cool-darkness-a1b2c3d4', pooled: true },
      tls: 'verified',
      channelBinding: true,
      user: 'voxigon_app',
      database: 'voxigon',
      port: '5432',
      local: false,
    });
    expect(describeConnection(DIRECT)?.neon).toEqual({
      endpoint: 'ep-cool-darkness-a1b2c3d4',
      pooled: false,
    });
    expect(
      describeConnection('postgres://u@ep-a-b-1-pooler.c-2.us-west-2.aws.neon.tech/d')?.neon,
    ).toEqual({ endpoint: 'ep-a-b-1', pooled: true });
    // A look-alike domain is not Neon
    expect(
      describeConnection('postgres://u@ep-a-b-1-pooler.neon.tech.evil.example/d')?.neon,
    ).toBeNull();
  });

  it.each([
    ['', 'off'],
    ['?sslmode=disable', 'off'],
    ['?ssl=true', 'verified'],
    ['?sslmode=require', 'verified'],
    ['?sslmode=verify-full', 'verified'],
    ['?sslmode=no-verify', 'unverified'],
    ['?ssl=no-verify', 'unverified'],
    ['?uselibpqcompat=true&sslmode=require', 'unverified'],
    ['?uselibpqcompat=true&sslmode=verify-full', 'verified'],
    ['?sslnegotiation=direct', 'verified'],
  ])('follows the TLS rules of node-postgres: "%s" is %s', (query, tls) => {
    expect(describeConnection(`postgres://u:p@db.example.com/d${query}`)?.tls).toBe(tls);
  });

  it('knows which hosts are local, and that a host parameter wins over the URL', () => {
    for (const h of ['localhost', '127.0.0.1', '[::1]', ''])
      expect(describeConnection(`postgres://${h}/d`)?.local, h).toBe(true);
    expect(describeConnection('postgres:///d?host=/var/run/postgresql')?.local).toBe(true);
    expect(describeConnection('postgres://localhost/d?host=db.example.com')?.local).toBe(false);
    expect(describeConnection('postgres://10.0.0.5/d')?.local).toBe(false);
  });

  it('refuses strings that are not a postgres URL', () => {
    expect(describeConnection(`psql 'postgresql://u:p@h/d'`)).toBeNull();
    expect(describeConnection('mysql://u:p@h/d')).toBeNull();
  });
});

describe('normalizeConnectionString', () => {
  it('makes the certificate check explicit', () => {
    const url = new URL(normalizeConnectionString(POOLED));
    expect(url.searchParams.get('sslmode')).toBe('verify-full');
    expect(url.password).toBe('s3cret');
  });
  it('drops sslrootcert=system, which only psql understands', () => {
    const url = new URL(
      normalizeConnectionString('postgres://u:p@h/d?sslmode=verify-full&sslrootcert=system'),
    );
    expect(url.searchParams.has('sslrootcert')).toBe(false);
    expect(url.searchParams.get('sslmode')).toBe('verify-full');
  });
  it('leaves everything else as it is', () => {
    for (const s of [
      'postgres://u:p@localhost:5432/d',
      'postgres://u:p@h/d?sslmode=no-verify',
      'postgres://u:p@h/d?uselibpqcompat=true&sslmode=require',
    ])
      expect(normalizeConnectionString(s)).toBe(s);
  });
});

describe('maskConnection', () => {
  it('never shows the password or the parameters', () => {
    expect(maskConnection(POOLED)).toBe(
      'voxigon_app@ep-cool-darkness-a1b2c3d4-pooler.ap-southeast-1.aws.neon.tech:5432/voxigon',
    );
    expect(maskConnection('not a url s3cret')).not.toContain('s3cret');
  });
});

describe('databaseReadinessProblems', () => {
  const problems = (DATABASE_URL: string, DATABASE_DIRECT_URL?: string) =>
    databaseReadinessProblems({ DATABASE_URL, DATABASE_DIRECT_URL });

  it('accepts the pair of connection strings that the Neon console gives out', () => {
    expect(problems(POOLED, DIRECT)).toEqual([]);
  });

  it('accepts a local database without TLS and without a direct URL', () => {
    expect(problems('postgres://u:p@localhost:5432/d')).toEqual([]);
  });

  it('requires verified TLS for every host that is not local', () => {
    expect(problems('postgres://u:p@db.example.com/d')[0]).toContain('暗号化されません');
    expect(problems('postgres://u:p@10.0.0.5/d?sslmode=no-verify')[0]).toContain('証明書を確かめ');
    expect(
      problems('postgres://u:p@localhost/d', 'postgres://u:p@db.example.com/d').join(),
    ).toContain('DATABASE_DIRECT_URL の接続が暗号化されません');
  });

  it('requires a direct URL next to a pooled Neon URL', () => {
    expect(problems(POOLED).join()).toContain('DATABASE_DIRECT_URL に設定してください');
    expect(problems(DIRECT)).toEqual([]);
  });

  it('refuses a pooled URL where the direct one belongs', () => {
    expect(problems(POOLED, POOLED).join()).toContain('Connection pooling を切った');
  });

  it('refuses two different targets: migrations would run on a database the app does not use', () => {
    const otherBranch = DIRECT.replace('ep-cool-darkness-a1b2c3d4', 'ep-late-frost-99999999');
    const otherDatabase = DIRECT.replace('/voxigon?', '/neondb?');
    for (const direct of [otherBranch, otherDatabase, 'postgres://u:p@localhost/voxigon'])
      expect(problems(POOLED, direct).join(), direct).toContain('接続先が違います');
  });

  it('refuses the default Neon role for the app because it bypasses row level security', () => {
    expect(problems(POOLED.replace('voxigon_app', 'neondb_owner'), DIRECT).join()).toContain(
      'neondb_owner',
    );
  });

  it('never repeats a password in a message', () => {
    const all = [
      problems('psql s3cret'),
      problems('postgres://u:s3cret@db.example.com/d', 'postgres://u:s3cret@x.example.com/e'),
      problems(POOLED.replace('voxigon_app', 'neondb_owner'), POOLED),
    ];
    expect(all.flat().length).toBeGreaterThan(4);
    expect(all.flat().join()).not.toContain('s3cret');
  });
});

describe('database settings in the config', () => {
  const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/db', SESSION_SECRET: 'x'.repeat(40) };

  it('has defaults, and falls back to DATABASE_URL for direct work', () => {
    const c = parseConfig({ ...base, DATABASE_DIRECT_URL: '' });
    expect(c).toMatchObject({
      DATABASE_POOL_MAX: 10,
      DATABASE_CONNECT_TIMEOUT_MS: 10_000,
      DATABASE_CONNECT_RETRY_MS: 10_000,
      DATABASE_IDLE_TIMEOUT_MS: 30_000,
      DATABASE_MAX_LIFETIME_SECONDS: 1_800,
      DATABASE_KEEPALIVE_MS: 10_000,
      DATABASE_APPLICATION_NAME: 'voxigon',
      DATABASE_STATEMENT_TIMEOUT_MS: 30_000,
      DATABASE_WORKER_STATEMENT_TIMEOUT_MS: 300_000,
    });
    expect(c.DATABASE_DIRECT_URL).toBeUndefined();
    expect(directDatabaseUrl(c)).toBe(base.DATABASE_URL);
    expect(directDatabaseUrl({ ...c, DATABASE_DIRECT_URL: 'postgres://d/x' })).toBe(
      'postgres://d/x',
    );
  });

  it('trims a value that was pasted with a line break', () => {
    const c = parseConfig({ ...base, DATABASE_URL: ` ${base.DATABASE_URL}\n` });
    expect(c.DATABASE_URL).toBe(base.DATABASE_URL);
  });

  it('checks the connection strings in staging and production only', () => {
    const remote = { ...base, DATABASE_URL: 'postgres://u:p@db.example.com/db' };
    expect(() => parseConfig(remote)).not.toThrow();
    for (const APP_ENV of ['staging', 'production']) {
      let found: string[] = [];
      try {
        parseConfig({ ...remote, APP_ENV });
      } catch (e) {
        found = (e as ConfigError).problems;
      }
      expect(found.join('\n'), APP_ENV).toContain('DATABASE_URL の接続が暗号化されません');
    }
  });

  it('can be read without the other secrets, for db:doctor', () => {
    expect(parseDatabaseConfig({ DATABASE_URL: base.DATABASE_URL }).DATABASE_POOL_MAX).toBe(10);
    expect(() => parseDatabaseConfig({})).toThrowError(ConfigError);
    expect(() => parseDatabaseConfig({ ...base, DATABASE_APPLICATION_NAME: 'a b' })).toThrowError(
      ConfigError,
    );
  });
});
