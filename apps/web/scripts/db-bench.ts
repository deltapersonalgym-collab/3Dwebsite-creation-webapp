/**
 * Measures the queries of the real services on a realistic volume (scripts/db-bench-seed.sql).
 *   TEST_DATABASE_SUPERUSER_URL=postgres://... pnpm exec tsx scripts/db-bench.ts prepare
 *   ... tsx scripts/db-bench.ts run <file.json>     every statement with EXPLAIN (ANALYZE, BUFFERS)
 *   ... tsx scripts/db-bench.ts cleanup <file.json> the same for the daily cleanup (deletes rows)
 *   ... tsx scripts/db-bench.ts report <before.json> <after.json>   both runs as Markdown
 *   ... tsx scripts/db-bench.ts migrate|drop
 * The services run as voxigon_app, so the plans include row level security. It creates its own
 * database (mirai_test_bench) and roles and touches nothing else. Never point it at a shared server.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { lightingMakerFixture } from '../../../packages/site-schema/src/fixtures';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { neonLikeDatabase } from '../test/neon-roles';

const superuserUrl = process.env.TEST_DATABASE_SUPERUSER_URL;
if (!superuserUrl) throw new Error('TEST_DATABASE_SUPERUSER_URL is required');
const neon = neonLikeDatabase(superuserUrl, 'mirai_test_bench', '_bench');
const adminUrl = Object.assign(new URL(superuserUrl), { pathname: '/mirai_test_bench' }).toString();
const [command, file, otherFile] = process.argv.slice(2);

/** About 20 KB, like a draft with six pages */
function sampleDocument() {
  const doc = lightingMakerFixture();
  const words = [
    '照明',
    '設計',
    '施工',
    '店舗',
    '省エネ',
    '静かな光',
    '現場',
    '調光',
    '保守',
    '実績',
  ];
  let n = 1;
  const text = (length: number) =>
    Array.from({ length }, () => words[(n = (n * 7919) % 104729) % words.length]).join('の');
  for (let p = 1; p <= 4; p++)
    doc.pages.push({
      id: `pg_info00000${p}`,
      slug: `info-${p}`,
      title: `ご案内 ${p}`,
      kind: 'custom',
      sections: Array.from({ length: 8 }, (_, s) => ({
        id: `sec_text000${p}${s}0`,
        type: 'text' as const,
        props: { heading: text(4), body: text(60) },
      })),
    });
  return doc;
}

function sampleManifest() {
  const file = (key: string) => ({
    key,
    sha256: 'a'.repeat(64),
    size: 41234,
    contentType: 'text/html',
  });
  return {
    version: 1,
    pages: Object.fromEntries(
      ['', 'products', 'info-1', 'info-2', 'info-3', 'info-4'].map((slug) => [
        slug,
        { ...file(`published/x/${slug}.html`), pageId: `pg_${slug}`, title: 'ご案内' },
      ]),
    ),
    notFound: file('published/x/404.html'),
    files: Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`assets/${i}.webp`, file(`public/x/${i}.webp`)]),
    ),
  };
}

async function withAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function prepare() {
  await neon.create();
  const { runMigrations } = await import('../src/server/db/migrate');
  await runMigrations(neon.ownerUrl);
  const quote = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'`;
  const seed = readFileSync(new URL('./db-bench-seed.sql', import.meta.url), 'utf8')
    .replaceAll('$DOC$', () => quote(sampleDocument()))
    .replaceAll('$MANIFEST$', () => quote(sampleManifest()));
  await withAdmin(async (c) => {
    await c.query(seed);
    await c.query('vacuum (analyze)');
    const { rows } = await c.query(
      `select relname as table, n_live_tup as rows, pg_size_pretty(pg_table_size(relid)) as size,
              pg_size_pretty(pg_indexes_size(relid)) as indexes
         from pg_stat_user_tables where n_live_tup > 0 order by pg_total_relation_size(relid) desc`,
    );
    console.table(rows);
  });
}

interface Plan {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  Plans?: Plan[];
}
interface Statement {
  sql: string;
  /** How often the scenario sends it (with other values). It is explained the first time */
  times: number;
  /** Median execution time of three runs with a warm cache */
  ms: number;
  /** Pages of 8 KB read from the cache and from disk */
  buffers: number;
  access: string[];
  triggers: { name: string; ms: number; calls: number }[];
  plan: string;
}

function accessPaths(plan: Plan, out = new Set<string>()): string[] {
  if (plan['Node Type'].includes('Scan') && (plan['Relation Name'] || plan['Index Name']))
    out.add(
      [plan['Node Type'], plan['Relation Name'], plan['Index Name']].filter(Boolean).join(' '),
    );
  for (const p of plan.Plans ?? []) accessPaths(p, out);
  return [...out];
}

type Send = (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

/** Runs the statement four times inside a savepoint (or its own transaction) that is rolled back */
async function explain(send: Send, inTransaction: boolean, text: string, values: unknown[]) {
  const options = 'analyze, buffers, settings';
  const runs: { ms: number; json: Record<string, unknown> }[] = [];
  let plan = '';
  for (let i = 0; i < 4; i++) {
    await send(inTransaction ? 'savepoint bench' : 'begin');
    const json = i > 0;
    const r = await send(`explain (${options}${json ? ', format json' : ''}) ${text}`, values);
    if (json) {
      const top = (r.rows[0]!['QUERY PLAN'] as Record<string, unknown>[])[0]!;
      runs.push({ ms: Number(top['Execution Time']), json: top });
    } else plan = r.rows.map((row) => row['QUERY PLAN']).join('\n');
    await send(inTransaction ? 'rollback to savepoint bench' : 'rollback');
  }
  const { ms, json } = runs.sort((a, b) => a.ms - b.ms)[1]!;
  const root = json.Plan as Plan & Record<string, number>;
  return {
    sql: text.replace(/\s+/g, ' ').trim(),
    times: 1,
    ms,
    buffers: (root['Shared Hit Blocks'] ?? 0) + (root['Shared Read Blocks'] ?? 0),
    access: accessPaths(root),
    triggers: ((json.Triggers as Record<string, unknown>[]) ?? [])
      .map((t) => ({
        name: String(t['Constraint Name'] ?? t['Trigger Name']),
        ms: Number(t.Time),
        calls: Number(t.Calls),
      }))
      .filter((t) => t.ms >= 1),
    plan,
  } satisfies Statement;
}

/** The database as the services see it, with a recorder for everything they send */
async function connect() {
  Object.assign(process.env, {
    APP_ENV: 'test',
    DATABASE_URL: neon.appUrl,
    SESSION_SECRET: 'bench-only-secret-0123456789abcdef0123456789',
    AI_PLATFORM_MONTHLY_BUDGET_YEN: '100000000',
    LOG_LEVEL: 'error',
  });
  const { createDb } = await import('../src/server/db/client');
  // Clears every limit, so that a slow statement is measured and not cancelled
  const { db, pool } = createDb(neon.appUrl, { max: 1, profile: 'migrate' });
  const recorder = { sent: 0, statements: null as Map<string, Statement> | null };
  pool.on('connect', (client) => {
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    const send = query as unknown as Send;
    let inTransaction = false;
    client.query = (async (...args: unknown[]) => {
      const callback =
        typeof args.at(-1) === 'function' ? (args.pop() as (...a: unknown[]) => void) : null;
      const config =
        typeof args[0] === 'string' ? { text: args[0] } : (args[0] as { text: string });
      const values = (args[1] ?? []) as unknown[];
      const text = config.text.trim();
      recorder.sent++;
      if (/^begin/i.test(text)) inTransaction = true;
      try {
        const own = /^(begin|commit|rollback|select set_config|select current_setting)/i.test(text);
        const seen = recorder.statements?.get(text);
        if (seen) seen.times++;
        else if (recorder.statements && !own)
          recorder.statements.set(text, await explain(send, inTransaction, text, values));
        const result = await (query(config, values) as Promise<unknown>);
        callback?.(undefined, result);
        return result;
      } catch (err) {
        if (!callback) throw err;
        callback(err);
      } finally {
        if (/^(commit|rollback)$/i.test(text)) inTransaction = false;
      }
    }) as typeof client.query;
  });
  return { db, pool, recorder };
}

interface Scenario {
  /** Everything it sends, transaction control included */
  statements: number;
  ms: number;
  queries: Statement[];
}

const slowestOf = (s: Scenario) => [...s.queries].sort((a, b) => b.ms - a.ms)[0];

function print(name: string, { ms, statements, queries }: Scenario) {
  const slowest = slowestOf({ ms, statements, queries });
  console.log(
    `${name.padEnd(44)} ${ms.toFixed(1).padStart(8)} ms ${String(statements).padStart(3)} statements` +
      `  slowest ${slowest?.ms.toFixed(1)} ms, ${slowest?.buffers} pages: ${slowest?.access.join(', ').slice(0, 150)}`,
  );
}

async function run() {
  const { db, pool, recorder } = await connect();
  const { withSystem } = await import('../src/server/db/tenant');
  const { sites, organizations, users } = await import('../src/server/db/schema');
  const { eq } = await import('drizzle-orm');
  const s = {
    ...(await import('../src/server/services/accounts')),
    ...(await import('../src/server/services/sessions')),
    ...(await import('../src/server/auth/rate-limit')),
    ...(await import('../src/server/services/context')),
    ...(await import('../src/server/services/sites')),
    ...(await import('../src/server/services/publications')),
    ...(await import('../src/server/services/reviews')),
    ...(await import('../src/server/services/assets')),
    ...(await import('../src/server/services/facts')),
    ...(await import('../src/server/services/forms')),
    ...(await import('../src/server/services/insights')),
    ...(await import('../src/server/services/audit-log')),
    ...(await import('../src/server/services/ai')),
    ...(await import('../src/server/services/members')),
    ...(await import('../src/server/services/domains')),
    ...(await import('../src/server/services/shares')),
    ...(await import('../src/server/services/fact-sync')),
    ...(await import('../src/server/services/extensions')),
    ...(await import('../src/server/services/support')),
    ...(await import('../src/server/services/ops-customers')),
    ...(await import('../src/server/billing/usage')),
    ...(await import('../src/server/jobs/queue')),
    ...(await import('../src/server/publish/serve')),
    ...(await import('../src/server/forms/submit')),
  };
  const ids = await withAdmin(async (c) => {
    const one = async (q: string) => (await c.query(q)).rows[0].v as string;
    return {
      org: await one(`select bench.id('org', 1) as v`),
      small: await one(`select bench.id('org', 2) as v`),
      user: await one(`select bench.id('user', 1) as v`),
      smallUser: await one(`select bench.id('user', 2) as v`),
      site: await one(`select bench.id('site', 1) as v`),
      smallSite: await one(`select bench.id('site', 201) as v`),
      reviewSite: await one(`select bench.id('site', 200) as v`),
      share: await one(`select md5('share1') as v`),
      auditCursor: await one(
        `select (created_at at time zone 'UTC')::text as v from audit_events where org_id = bench.id('org', 1) order by created_at limit 1 offset 50000`,
      ),
    };
  });
  const token = `session200000`;
  const ctx = await s.resolveOrgContext(db, ids.user, ids.org, 'org.view');
  const small = await s.resolveOrgContext(db, ids.smallUser, ids.small, 'org.view');
  const [operator] = await db.select().from(users).where(eq(users.email, 'user1500@example.test'));
  const op = { db, user: operator! };
  const types = [
    'ai.run',
    'domain.certificate',
    'email.send',
    'extension.deliver',
    'form.deliver',
    'org.export',
    'org.export.expire',
    'search.sync',
    'site.publish',
  ];
  const serve = (host: string) => {
    s.resetServeCacheForTests();
    return s.resolveSite(host, {
      db,
      storage: {} as never,
      cacheMs: 0,
      sitesBaseDomain: 'sites.localhost',
      httpsOnly: false,
      now: Date.now,
    });
  };
  const formSite = { siteId: ids.site, orgId: ids.org, publicationId: randomUUID() };
  const form = {
    pageSlug: '',
    heading: 'お問い合わせ',
    purpose: 'inquiry' as const,
    successMessage: '',
    fields: [],
  };
  const deletes = (table: typeof sites | typeof organizations | typeof users, id: string) =>
    withSystem(db, async (tx) => {
      await tx.execute(sql`select set_config('app.audit_purge', 'on', true)`);
      await tx.delete(table).where(eq(table.id, id));
      tx.rollback();
    }).catch(() => undefined);

  const scenarios: Record<string, () => Promise<unknown>> = {
    'session of a request': () => s.getSessionUser(db, token),
    'rate limit': () => s.consumeRateLimit(db, 'login-ip:77', 50, 900),
    'organization context': () => s.resolveOrgContext(db, ids.user, ids.org, 'org.view'),
    'my organizations': () => s.listMyOrgs(db, ids.user),
    'members page': () => s.listMembers(ctx),
    'dashboard, 200 sites': () => s.listSiteCards(ctx),
    'dashboard, 6 sites': () => s.listSiteCards(small),
    'pending reviews': () => s.listPendingReviews(ctx),
    'studio: draft': () => s.getDraft(ctx, ids.site),
    'studio: revisions': () => s.listRevisions(ctx, ids.site),
    'studio: assets': () => s.listAssets(ctx),
    'studio: assets, small organization': () => s.listAssets(small),
    'studio: facts': () => s.listFacts(ctx, ids.site),
    'studio: AI runs': () => s.listAiRuns(ctx, ids.site),
    'studio: review summary': () => s.getReviewSummary(ctx, ids.site),
    'studio: review summary, approval pending': () => s.getReviewSummary(ctx, ids.reviewSite),
    publications: () => s.listPublications(ctx, ids.site),
    domains: () => s.getPublishSettings(ctx, ids.site),
    'preview shares': () => s.listShares(ctx, ids.site),
    'fact syncs': () => s.listFactSyncs(ctx, ids.site),
    'extensions of a site': () => s.listInstallations(ctx, ids.site),
    'form inbox': () => s.listSubmissions(ctx, ids.site),
    'form inbox, small site': () => s.listSubmissions(small, ids.smallSite),
    'insights, 90 days': () => s.getInsights(ctx, ids.site, 90),
    'insights, 90 days, small site': () => s.getInsights(small, ids.smallSite, 90),
    'audit log, first page': () => s.listAuditEvents(ctx, {}),
    'audit log, first page, small organization': () => s.listAuditEvents(small, {}),
    'audit log, category': () => s.listAuditEvents(ctx, { category: 'publish' }),
    'audit log, rare category': () => s.listAuditEvents(ctx, { category: 'org' }),
    'audit log, person': () => s.listAuditEvents(ctx, { actorUserId: ids.user }),
    'audit log, site': () => s.listAuditEvents(ctx, { siteId: ids.site }),
    'audit log, 50,000 rows back': () =>
      s
        .listAuditEvents(ctx, {
          cursor: Buffer.from(`${ids.auditCursor}|${ids.org}`).toString('base64url'),
        })
        .catch(() => undefined),
    'audit CSV, 30 days': () =>
      s.auditEventsCsv(ctx, {
        from: new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10),
      }),
    'usage counters': () => s.inOrg(ctx, (tx) => s.usageCounts(tx, ids.org)),
    'usage counters, small organization': () =>
      s.inOrg(small, (tx) => s.usageCounts(tx, ids.small)),
    'AI usage of the month': () => s.getAiUsage(ctx),
    'serve a site by subdomain': () => serve('site-13.sites.localhost'),
    'serve a site by domain': () => serve('www.example-26.test'),
    'certificate check': () => s.tlsAllowed(db, 'www.example-26.test'),
    'open a preview share': () => s.findShare(db, ids.share),
    'form submission': () =>
      s.recordSubmission(
        db,
        formSite,
        'sec_form000001',
        form,
        { fields: [{ name: 'a', label: 'a', value: randomUUID() }], requesterEmail: null },
        'https://example.test',
        'ja',
      ),
    'job claim, nothing due': () => s.claimNextJob(db, 'bench', ['ops.alert'], 60_000),
    'job claim, 20,000 waiting': async () => {
      await withAdmin((c) =>
        c.query(
          `insert into jobs (type, status, priority, run_at) select 'email.send', 'queued', 100, now() - interval '1 minute' from generate_series(1, 20000)`,
        ),
      );
      await s.claimNextJob(db, 'bench', types, 60_000);
      await withAdmin((c) =>
        c.query(`delete from jobs where type = 'email.send' and status in ('queued', 'running')`),
      );
    },
    'operators: customers': () => s.opsListCustomers(op, ''),
    'operators: customer': () => s.opsCustomerDetail(op, ids.org),
    'operators: tickets': () => s.opsListTickets(op, 'open'),
    'password reset': () =>
      s.resetPassword(db, 'unknown-token', 'correct-horse-battery').catch(() => undefined),
    'AI request (with the limits)': async () => {
      const draft = await s.getDraft(ctx, ids.site);
      await s.requestAiRun(ctx, ids.site, {
        kind: 'edit',
        instruction: '見出しを短く',
        requestId: `req_${randomUUID()}`,
        baseRevisionId: draft.revision.id,
      });
      await withAdmin((c) =>
        c.query(
          `delete from ai_runs where status = 'queued'; delete from jobs where type = 'ai.run' and status = 'queued'`,
        ),
      );
    },
    'delete a site': () => deletes(sites, ids.site),
    'delete an organization': () => deletes(organizations, ids.small),
    'delete a user': () => deletes(users, ids.user),
  };

  const report: Record<string, Scenario> = {};
  for (const [name, scenario] of Object.entries(scenarios)) {
    const times: number[] = [];
    const repeat = /delete|request|waiting/.test(name) ? 1 : 5;
    for (let i = 0; i < repeat; i++) {
      recorder.sent = 0;
      const t0 = performance.now();
      await scenario();
      times.push(performance.now() - t0);
    }
    const statements = recorder.sent;
    recorder.statements = new Map();
    await scenario();
    const queries = [...recorder.statements.values()];
    recorder.statements = null;
    report[name] = { statements, ms: times.sort((a, b) => a - b)[repeat >> 1]!, queries };
    print(name, report[name]);
  }
  if (file) writeFileSync(file, JSON.stringify(report, null, 1));
  await pool.end();
}

/** The first night deletes the records of most of a year, the second one finds nothing to do */
async function cleanup() {
  const { db, pool, recorder } = await connect();
  const { cleanUp } = await import('../src/server/services/maintenance');
  const report: Record<string, Scenario> = {};
  for (const name of ['first night', 'nothing due']) {
    recorder.sent = 0;
    recorder.statements = new Map();
    const t0 = performance.now();
    console.log(await cleanUp(db, { jobDays: 90, emailDays: 90 }));
    // Includes the four extra runs of each statement for its plan
    const ms = performance.now() - t0;
    report[name] = { statements: recorder.sent, ms, queries: [...recorder.statements.values()] };
    print(name, report[name]);
    await withAdmin((c) => c.query('vacuum (analyze)'));
  }
  if (file) writeFileSync(file, JSON.stringify(report, null, 1));
  await pool.end();
}

/** Every scenario in a table, then the plans of the statements that made a difference */
function report(beforeFile: string, afterFile: string) {
  const read = (name: string) =>
    JSON.parse(readFileSync(name, 'utf8')) as Record<string, Scenario | undefined>;
  const [before, after] = [read(beforeFile), read(afterFile)];
  const arrow = (a: string | number, b: string | number) => (a === b ? `${a}` : `${a} → ${b}`);
  const table = [
    '| Scenario | Statements | Total, ms | Slowest statement, ms | Its pages (8 KB) |',
    '| --- | --- | --- | --- | --- |',
  ];
  const plans: string[] = [];
  for (const [name, a] of Object.entries(after)) {
    const b = before[name];
    const [slowB, slowA] = [b && slowestOf(b), a && slowestOf(a)];
    if (!a || !b || !slowB || !slowA) continue;
    const cells = [
      arrow(b.statements, a.statements),
      arrow(b.ms.toFixed(1), a.ms.toFixed(1)),
      arrow(slowB.ms.toFixed(1), slowA.ms.toFixed(1)),
      arrow(slowB.buffers, slowA.buffers),
    ];
    table.push(`| ${[name, ...cells].join(' | ')} |`);
    // The same statement afterwards, or the slowest one where the statement itself was changed
    const same = a.queries.find((q) => q.sql === slowB.sql) ?? slowA;
    const samePlan = same.access.join() === slowB.access.join() && slowB.triggers.length === 0;
    if (slowB.ms < 1 || slowB.ms < 1.5 * slowA.ms || samePlan) continue;
    plans.push(`## ${name}`);
    for (const [title, q] of [
      ['Before', slowB],
      ['After', same],
    ] as const) {
      const triggers = q.triggers.map((t) => `${t.name}: ${t.ms} ms, ${t.calls} calls`);
      const text = [`-- ${title}`, q.sql, '', q.plan, ...triggers];
      plans.push(`\`\`\`text\n${text.join('\n').replace(/[ \t]+$/gm, '')}\n\`\`\``);
    }
  }
  console.log([table.join('\n'), ...plans].join('\n\n'));
}

switch (command) {
  case 'prepare':
    await prepare();
    break;
  case 'migrate': {
    const { runMigrations } = await import('../src/server/db/migrate');
    await runMigrations(neon.ownerUrl);
    await withAdmin((c) => c.query('vacuum (analyze)'));
    break;
  }
  case 'run':
    await run();
    break;
  case 'cleanup':
    await cleanup();
    break;
  case 'report':
    report(file!, otherFile!);
    break;
  case 'drop':
    await neon.drop();
    break;
  default:
    throw new Error(
      'Usage: tsx scripts/db-bench.ts prepare | run | cleanup | report | migrate | drop',
    );
}
