import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { and, eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { resetConfigForTests } from '../src/server/config';
import { loadEntitlements } from '../src/server/billing/entitlements';
import type { BillingInterval, PaidPlanKey } from '../src/server/billing/plans';
import { resetPriceCacheForTests } from '../src/server/billing/prices';
import { StripeClient, verifyStripeSignature } from '../src/server/billing/stripe';
import { createDb } from '../src/server/db/client';
import { runMigrations } from '../src/server/db/migrate';
import { billingAccounts, emailOutbox } from '../src/server/db/schema';
import { withSystem } from '../src/server/db/tenant';
import { JobWorker } from '../src/server/jobs/worker';
import {
  BILLING_EVENT_JOB,
  billingEventHandler,
  receiveStripeEvent,
  startCheckout,
  type IncomingEvent,
} from '../src/server/services/billing';
import { dropDatabase } from './drop-database';
import { FAKE_PRICES, FakeStripe, type FakeStripeOptions } from './fake-stripe';
import { pooled } from './pooled';

const SECRET = 'whsec_test_fixture_0123456789';

/**
 * A deployment with contracts for one test file: the fake Stripe, a receiver that does what the webhook route does,
 * the settings that connect both, and a database of its own. In the database that all test files share, the worker of
 * one file would take the notifications of another and ask the wrong Stripe. `stop` puts everything back.
 */
export async function startBilling(opts: FakeStripeOptions = {}) {
  const adminUrl =
    process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://mirai:mirai@localhost:5432/postgres';
  const dbName = `mirai_test_billing_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database "${dbName}"`);
  await admin.end();
  const databaseUrl = Object.assign(new URL(adminUrl), { pathname: `/${dbName}` }).toString();
  await runMigrations(databaseUrl);
  const { db, pool } = createDb(pooled(databaseUrl), 5);

  const receiver = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', async () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const v = verifyStripeSignature(raw, req.headers['stripe-signature'] as string, SECRET);
      if (!v.ok) return void res.writeHead(400).end(v.reason);
      try {
        const r = await receiveStripeEvent(db, JSON.parse(raw) as IncomingEvent);
        res.writeHead(200).end(JSON.stringify(r));
      } catch (err) {
        res.writeHead(500).end(String(err));
      }
    });
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  const { port } = receiver.address() as { port: number };
  const fake = new FakeStripe({ url: `http://127.0.0.1:${port}/webhook`, secret: SECRET }, opts);
  const settings: Record<string, string> = {
    DATABASE_URL: databaseUrl,
    BILLING_DRIVER: 'stripe',
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_WEBHOOK_SECRET: SECRET,
    STRIPE_PRICE_PERSONAL_MONTHLY: FAKE_PRICES.personal.month,
    STRIPE_PRICE_PERSONAL_YEARLY: FAKE_PRICES.personal.year,
    STRIPE_PRICE_TEAM_MONTHLY: FAKE_PRICES.team.month,
    STRIPE_PRICE_TEAM_YEARLY: FAKE_PRICES.team.year,
    STRIPE_API_BASE: await fake.start(),
    APP_BASE_URL: 'http://127.0.0.1:3999',
  };
  const before = Object.fromEntries(Object.keys(settings).map((k) => [k, process.env[k]]));
  const apply = (env: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(env))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    resetConfigForTests();
    resetPriceCacheForTests();
  };
  apply(settings);

  /** 届いた通知のジョブを流す */
  async function runJobs() {
    await db.execute(
      sql`update jobs set run_at = now() where status = 'queued' and type = ${BILLING_EVENT_JOB}`,
    );
    const w = new JobWorker({ db, handlers: [billingEventHandler], leaseMs: 10_000 });
    let n = 0;
    while (await w.runOnce()) n++;
    return n;
  }

  async function account(orgId: string) {
    const [a] = await withSystem(db, (tx) =>
      tx.select().from(billingAccounts).where(eq(billingAccounts.orgId, orgId)),
    );
    return a!;
  }

  return {
    db,
    fake,
    /** Other settings for a part of a file, for example without a yearly price */
    configure: apply,
    settings,
    /** A direct connection, for what a person does in the Stripe Dashboard */
    client: () => new StripeClient({ secretKey: 'sk_test_fake', apiBase: fake.url }),
    runJobs,
    account,
    state: (orgId: string, now?: Date) =>
      withSystem(db, (tx) => loadEntitlements(tx, orgId, undefined, now)),
    mails: (to: string, kind: string) =>
      withSystem(db, (tx) =>
        tx
          .select()
          .from(emailOutbox)
          .where(and(eq(emailOutbox.toAddress, to), eq(emailOutbox.kind, kind))),
      ),
    /** Money that stayed with us */
    charged: (customer: string) =>
      fake.charges
        .filter((c) => c.customer === customer)
        .reduce((sum, c) => sum + c.amount - c.refunded, 0),
    /** 申し込んで支払いまで済ませる */
    async subscribe(
      owner: {
        ctx: Parameters<typeof startCheckout>[0];
        org: { id: string };
        user: { email: string };
      },
      plan: PaidPlanKey,
      interval: BillingInterval = 'month',
    ) {
      const { url } = await startCheckout(
        { ...owner.ctx, userEmail: owner.user.email },
        { plan, interval },
      );
      const sessionId = url.split('/').at(-1)!;
      const r = await fake.completeCheckout(sessionId);
      if (!r.ok) throw new Error(`checkout failed: ${r.reason}`);
      await runJobs();
      const a = await account(owner.org.id);
      return {
        sessionId,
        subscriptionId: a.stripeSubscriptionId!,
        customer: a.stripeCustomerId!,
      };
    },
    async stop() {
      apply(before);
      await fake.stop();
      await new Promise<void>((r) => receiver.close(() => r()));
      await pool.end();
      await dropDatabase(adminUrl, dbName);
    },
  };
}
export type BillingFixture = Awaited<ReturnType<typeof startBilling>>;
