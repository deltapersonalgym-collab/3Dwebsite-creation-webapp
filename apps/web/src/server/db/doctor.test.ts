import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { dropDatabase } from '../../../test/drop-database';
import { FaultProxy, freePort } from '../../../test/fault-proxy';
import { neonLikeDatabase, type NeonLikeDatabase } from '../../../test/neon-roles';
import { formatReport, type CheckLevel, type DoctorReport } from '../doctor/report';
import { runDoctor } from './doctor';
import { runMigrations } from './migrate';

const urls = {
  DATABASE_URL: inject('databaseUrl'),
  DATABASE_DIRECT_URL: inject('databaseDirectUrl'),
};
const of = (report: DoctorReport, level: CheckLevel) =>
  report.sections.flatMap((s) => s.checks).filter((c) => c.level === level);
const problems = (report: DoctorReport) => of(report, 'error').map((c) => `${c.name}：${c.detail}`);
const all = (report: DoctorReport) => formatReport(report, 'データベースの診断');

async function query(url: string, text: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(text);
  } finally {
    await client.end();
  }
}

describe('db doctor', () => {
  it('finds nothing wrong with a database that is set up', async () => {
    const report = await runDoctor(urls);
    expect(problems(report)).toEqual([]);
    expect(report.ok).toBe(true);
    const text = all(report);
    expect(text).toContain('PostgreSQL ');
    expect(text).toContain('行レベルセキュリティを迂回できません');
    expect(text).toMatch(/組織のデータを持つ \d+ の表すべてで、行レベルセキュリティが強制/);
    expect(text).toMatch(/最新です（00\d\d_/);
    expect(text).toContain('アプリと同じデータベースです');
    expect(text).toContain('結果：問題はありません。');
    if (process.env.TEST_DATABASE_POOL_URL) {
      expect(text).toContain('プール接続');
      expect(text).toContain('直接の接続');
      const swapped = await runDoctor({ ...urls, DATABASE_DIRECT_URL: urls.DATABASE_URL });
      expect(problems(swapped).join()).toContain('接続の方式：プールを通しています');
      expect(text).toContain('サーバー側の接続が替わっても使えます');
    } else {
      expect(text).not.toContain('プール接続');
    }
  });

  it('measures the clock against the server', async () => {
    const behind = (seconds: number) =>
      runDoctor({ DATABASE_URL: urls.DATABASE_URL }, { now: () => Date.now() - seconds * 1000 });
    const late = await behind(5);
    expect(of(late, 'warn').map((c) => c.name)).toEqual(['時計']);
    expect(late.ok).toBe(true);
    expect(problems(await behind(60)).join()).toContain('時計：サーバーの時計との差は 60.0 秒');
  });

  it('says so when it cannot tell which migrations there should be', async () => {
    vi.stubEnv('MIGRATIONS_DIR', '/nowhere');
    try {
      const report = await runDoctor({ DATABASE_URL: urls.DATABASE_URL });
      expect(of(report, 'warn').map((c) => c.detail)).toEqual([
        expect.stringContaining('一覧（/nowhere）を読めない'),
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  describe('connections that do not work', () => {
    const SECRET = 'do-not-show-me';
    const failure = async (change: (url: URL) => void) => {
      const url = new URL(urls.DATABASE_URL);
      url.password = SECRET;
      change(url);
      const report = await runDoctor({
        DATABASE_URL: url.toString(),
        DATABASE_CONNECT_RETRY_MS: '0',
      });
      expect(report.ok).toBe(false);
      expect(all(report)).not.toContain(SECRET);
      return problems(report).join('\n');
    };

    it('explains a wrong password without showing it', async () => {
      expect(await failure(() => undefined)).toContain('ロール名かパスワードが違います');
    });

    it('explains a server that does not answer', async () => {
      const port = String(await freePort());
      expect(await failure((url) => (url.port = port))).toContain('サーバーにつながりません');
    });

    it('explains the errors of Neon itself', async () => {
      const proxy = await new FaultProxy(urls.DATABASE_URL).start();
      try {
        const port = new URL(proxy.url).port;
        proxy.mode = 'waking';
        expect(await failure((url) => (url.port = port))).toContain(
          "Couldn't connect to compute node",
        );
        proxy.mode = 'suspended';
        expect(await failure((url) => (url.port = port))).toContain('支出の上限に達しました');
      } finally {
        await proxy.stop();
      }
    });

    it('stops at settings that cannot work', async () => {
      const report = await runDoctor({ DATABASE_URL: `psql 'postgresql://a:${SECRET}@h/db'` });
      expect(problems(report)).toEqual([expect.stringContaining('postgresql:// で始まる')]);
      expect(problems(await runDoctor({})).join()).toContain('DATABASE_URL は必須です');
      const pooled = `postgresql://voxigon_app:${SECRET}@ep-a-1-pooler.ap-southeast-1.aws.neon.tech/x`;
      const neon = all(await runDoctor({ DATABASE_URL: pooled, DATABASE_CONNECT_RETRY_MS: '0' }));
      expect(neon).toContain('の接続が暗号化されません');
      expect(neon).toContain('DATABASE_DIRECT_URL に設定してください');
      expect(neon).not.toContain(SECRET);
    });
  });

  describe('TLS', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'voxigon-doctor-'));
    const file = (name: string) => path.join(dir, name);
    let proxy: FaultProxy;
    beforeAll(async () => {
      execFileSync('openssl', [
        ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'],
        ...['-days', '2', '-subj', '/O=voxigon test/CN=localhost'],
        ...['-addext', 'subjectAltName=DNS:localhost'],
        ...['-keyout', file('key.pem'), '-out', file('cert.pem')],
      ]);
      const [key, cert] = ['key.pem', 'cert.pem'].map((f) => readFileSync(file(f), 'utf8'));
      proxy = await new FaultProxy(urls.DATABASE_DIRECT_URL, 0, {
        key: key!,
        cert: cert!,
      }).start();
    });
    afterAll(async () => {
      await proxy?.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const through = (host: string, params: string) => {
      const url = new URL(proxy.url);
      url.hostname = host;
      return runDoctor({
        DATABASE_URL: `${url.toString()}?${params}`,
        DATABASE_CONNECT_RETRY_MS: '0',
      });
    };
    const trusted = `sslrootcert=${file('cert.pem')}`;

    // The proxy drops unknown startup parameters, so they cannot tell what kind of connection it is
    it('sees a direct connection through a proxy like the one of Neon', async () => {
      const url = new URL(proxy.url);
      url.hostname = 'localhost';
      const direct = `${url.toString()}?sslmode=verify-full&${trusted}`;
      const report = await runDoctor({ DATABASE_URL: direct, DATABASE_DIRECT_URL: direct });
      expect(problems(report)).toEqual([]);
      const kinds = report.sections.flatMap((s) => s.checks).filter((c) => c.name === '接続の方式');
      expect(kinds.map((c) => c.detail)).toEqual([
        '直接の接続（プールなし）',
        '直接の接続（プールなし）',
      ]);
    });

    it('checks the certificate that the app would see', async () => {
      const report = await through('localhost', `sslmode=verify-full&${trusted}`);
      expect(problems(report)).toEqual([]);
      expect(all(report)).toMatch(
        /TLSv1\.3。証明書の発行元は voxigon test、期限は 20\d\d-\d\d-\d\d（接続先を確認済み）/,
      );
    });

    it('refuses an unknown issuer and another host name, also with sslmode=require', async () => {
      const unknown = await through('localhost', 'sslmode=require');
      expect(problems(unknown).join()).toContain('接続先の証明書を確かめられません');
      const otherName = await through('127.0.0.1', `sslmode=require&${trusted}`);
      expect(problems(otherName).join()).toContain('接続先の証明書を確かめられません');
    });
  });

  describe('a database that is not in order', () => {
    const adminUrl =
      process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://mirai:mirai@localhost:5432/postgres';
    const dbName = `mirai_test_doctor_${randomBytes(4).toString('hex')}`;
    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    const env = { DATABASE_URL: url.toString() };
    beforeAll(() => query(adminUrl, `create database "${dbName}"`));
    afterAll(() => dropDatabase(adminUrl, dbName));

    it('asks for the migrations, names what is not isolated and what another database is', async () => {
      expect(problems(await runDoctor(env))).toEqual([
        expect.stringContaining('マイグレーション：まだ実行されていません'),
      ]);

      await runMigrations(env.DATABASE_URL);
      expect(problems(await runDoctor(env))).toEqual([]);

      await query(
        env.DATABASE_URL,
        `delete from drizzle.__drizzle_migrations
          where created_at = (select max(created_at) from drizzle.__drizzle_migrations);
         alter table sites no force row level security;
         alter table assets disable row level security;
         create policy everyone on memberships using (true)`,
      );
      const found = problems(await runDoctor(env));
      expect(found).toEqual([
        expect.stringMatching(/^マイグレーション：未適用が 1 件あります（00\d\d_/),
        '組織の分離：行レベルセキュリティが強制されていない表があります：assets、sites',
        '組織の分離：ポリシーが tenant_isolation だけではない表：memberships',
      ]);

      // Older than the last migration that ran here, so drizzle would never run it
      await query(
        env.DATABASE_URL,
        `delete from drizzle.__drizzle_migrations
          where created_at = (select created_at from drizzle.__drizzle_migrations
                               order by created_at desc offset 1 limit 1)`,
      );
      expect(problems(await runDoctor(env)).slice(0, 2)).toEqual([
        expect.stringMatching(
          /^マイグレーション：実行されずに飛ばされたものが 1 件あります（00\d\d_/,
        ),
        expect.stringMatching(/^マイグレーション：未適用が 1 件あります（00\d\d_/),
      ]);

      const mixed = await runDoctor({ ...urls, DATABASE_DIRECT_URL: env.DATABASE_URL });
      expect(problems(mixed).join('\n')).toContain('接続先：アプリと違うデータベース');
    });
  });

  // Creating roles needs a superuser, as in roles.test.ts
  const superuserUrl = process.env.TEST_DATABASE_SUPERUSER_URL;
  describe.skipIf(!superuserUrl)('the roles of a Neon project', () => {
    const suffix = `_${randomBytes(4).toString('hex')}`;
    let neon: NeonLikeDatabase;
    beforeAll(async () => {
      neon = neonLikeDatabase(superuserUrl!, `mirai_test_doctor${suffix}`, suffix);
      await neon.create();
    });
    afterAll(() => neon?.drop());

    it('sees a migration by the wrong role, and the set-up file repairs it', async () => {
      // The likeliest mistake: the connection string that the console shows first
      await runMigrations(neon.consoleUrl);
      const wrong = await runDoctor({
        DATABASE_URL: neon.appUrl,
        DATABASE_DIRECT_URL: neon.ownerUrl,
      });
      expect(problems(wrong)).toEqual([
        expect.stringMatching(/^権限：読み書きできない表が \d+ あります.*neon-setup\.sql/),
        expect.stringMatching(/^ロール：持ち主が voxigon_owner\w+ ではない表が \d+ あり/),
      ]);

      await neon.setup();
      const repaired = await runDoctor({
        DATABASE_URL: neon.appUrl,
        DATABASE_DIRECT_URL: neon.ownerUrl,
      });
      expect(problems(repaired)).toEqual([]);
      expect(of(repaired, 'warn')).toEqual([]);
      const owners = await query(
        neon.ownerUrl,
        `select distinct pg_get_userbyid(owner) as owner from (
           select relowner as owner from pg_class
            where relnamespace in ('public'::regnamespace, 'drizzle'::regnamespace)
           union all select proowner from pg_proc where pronamespace = 'public'::regnamespace
           union all select typowner from pg_type where typnamespace = 'public'::regnamespace
           union all select nspowner from pg_namespace where nspname = 'drizzle') all_objects`,
      );
      expect(owners.rows).toEqual([{ owner: `voxigon_owner${suffix}` }]);
    });

    it('refuses the role of the console for the app, and the app role for migrations', async () => {
      const strong = await runDoctor({ DATABASE_URL: neon.consoleUrl });
      expect(problems(strong)).toEqual([expect.stringContaining('BYPASSRLS 付きです')]);
      const migrator = await runDoctor({
        DATABASE_URL: neon.appUrl,
        DATABASE_DIRECT_URL: neon.consoleUrl,
      });
      expect(of(migrator, 'warn').map((c) => c.detail)).toEqual([
        expect.stringContaining('アプリの権限が付きません'),
      ]);
      const weak = await runDoctor({
        DATABASE_URL: neon.appUrl,
        DATABASE_DIRECT_URL: neon.appUrl,
      });
      expect(problems(weak)).toEqual([expect.stringContaining('では表を作れません')]);
    });
  });
});
