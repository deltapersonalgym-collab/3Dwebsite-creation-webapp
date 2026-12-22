/**
 * From a refused request to the offer that the upgrade prompt shows (T-102). The errors and the overview come from the
 * real services, so that the server and the browser cannot drift apart.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BillingOverview } from '@/components/PlanChange';
import type { UiLocale } from '@/i18n/locales';
import { messagesFor } from '@/i18n/messages';
import { planNeedText } from '@/i18n/plan-text';
import { createTranslator } from '@/i18n/t';
import { upgradeNeed, upgradeOffer, type UpgradeNeed } from '@/lib/upgrade';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner, uniqueEmail } from '../../../test/factories';
import type { Database } from '../db/client';
import { memberships, type MemberRole } from '../db/schema';
import { withSystem } from '../db/tenant';
import type { AppError } from '../errors';
import { localizeError } from '../i18n-errors';
import { getBillingOverview, grantManualPlan, setCancellation } from '../services/billing';
import { resolveOrgContext, type OrgContext } from '../services/context';
import { addDomain } from '../services/domains';
import { inviteMember, updateOrg } from '../services/members';
import { createSite } from '../services/sites';
import { loadEntitlements, missingFeature } from './entitlements';

let b: BillingFixture;
let db: Database;
beforeAll(async () => {
  b = await startBilling();
  ({ db } = b);
});
afterAll(() => b.stop());

type Owner = Awaited<ReturnType<typeof createOwner>>;

/** As the browser gets it: through JSON */
const wire = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T;
const overview = async (ctx: OrgContext) => wire<BillingOverview>(await getBillingOverview(ctx));
/** What `apiFetch` throws for the error of a service */
async function refused(p: Promise<unknown>, locale: UiLocale = 'ja') {
  const e = (await p.then(
    () => null,
    (err: unknown) => err,
  )) as AppError | null;
  if (!e) throw new Error('The request was accepted');
  expect(e.status).toBe(402);
  return wire<{ code: string; message: string; details: unknown }>({
    code: e.code,
    message: localizeError(locale, e.code, e.message, e.details),
    details: e.details,
  });
}
const need = (reason: unknown): UpgradeNeed => {
  const n = upgradeNeed(reason);
  if (!n) throw new Error('No upgrade helps here');
  return n;
};
async function member(o: Owner, role: MemberRole) {
  const other = await createOwner(db, { orgName: `所属の元 ${role}` });
  await withSystem(db, (tx) =>
    tx.insert(memberships).values({ orgId: o.org.id, userId: other.user.id, role }),
  );
  return resolveOrgContext(db, other.user.id, o.org.id, 'org.view');
}
const ai = (code: string) => need({ code, message: 'AIの上限' });

describe('the offer after a refused request', () => {
  it('sells the first subscription to an owner of a Free organization, with both intervals', async () => {
    const o = await createOwner(db, { orgName: '一覧の上限' });
    await createSite(o.ctx, { name: '1つ目' });
    const n = need(await refused(createSite(o.ctx, { name: '2つ目' })));
    expect(n).toMatchObject({
      about: 'plan',
      details: { limit: 'sites', current: 1, max: 1, plan: 'free', requiredPlan: 'personal' },
      message:
        'Free プランで使えるサイトは1件までです。使っていないサイトをアーカイブすると、空きができます。Personal プランで増やせます。',
    });
    const offer = upgradeOffer(await overview(o.ctx), n);
    expect(offer).toMatchObject({
      kind: 'plan',
      way: 'checkout',
      intervals: ['month', 'year'],
      interval: 'month',
      plan: {
        key: 'personal',
        prices: {
          month: { state: 'available', amount: 1_980, taxBehavior: 'inclusive' },
          year: { state: 'available', amount: 17_760, taxBehavior: 'inclusive' },
        },
      },
    });
  });

  it('tells every other member which owner to ask, admins too', async () => {
    const o = await createOwner(db, { orgName: '依頼する相手' });
    const n = need(await refused(addDomain(o.ctx, await site(o), { hostname: 'shop.example.jp' })));
    for (const role of ['admin', 'publisher', 'viewer'] as const) {
      const seen = await overview(await member(o, role));
      expect(seen.owners).toEqual(['テスト 太郎']);
      expect(upgradeOffer(seen, n)).toMatchObject({ kind: 'plan', way: 'ask' });
    }
  });

  it('changes a running subscription, and leaves out an interval that would not help now', async () => {
    const o = await createOwner(db, { orgName: '月払いから' });
    await b.subscribe(o, 'personal', 'month');
    const n = need(await refused(updateOrg(o.ctx, { requirePublishApproval: true })));
    expect(n).toMatchObject({ details: { feature: 'approvals', requiredPlan: 'team' } });
    expect(upgradeOffer(await overview(o.ctx), n)).toMatchObject({
      kind: 'plan',
      way: 'change',
      plan: { key: 'team' },
      intervals: ['month', 'year'],
      interval: 'month',
    });

    // From yearly to monthly payment the change would wait for the end of the paid year
    const y = await createOwner(db, { orgName: '年払いから' });
    await b.subscribe(y, 'personal', 'year');
    expect(upgradeOffer(await overview(y.ctx), n)).toMatchObject({
      way: 'change',
      intervals: ['year'],
      interval: 'year',
    });
  });

  it('offers only what is sold: without a yearly price there is nothing to choose', async () => {
    const o = await createOwner(db, { orgName: '月払いだけ' });
    const n = ai('ai_free_allowance_exhausted');
    b.configure({ STRIPE_PRICE_PERSONAL_YEARLY: undefined });
    try {
      expect(upgradeOffer(await overview(o.ctx), n)).toMatchObject({
        plan: { key: 'personal' },
        intervals: ['month'],
      });
    } finally {
      b.configure(b.settings);
    }
  });

  it('asks to put the running contract in order first', async () => {
    const o = await createOwner(db, { orgName: '先に直す' });
    const s = await b.subscribe(o, 'personal');
    const n = need({ feature: 'extensions', plan: 'personal', requiredPlan: 'team' });
    await setCancellation(o.ctx, true);
    expect(upgradeOffer(await overview(o.ctx), n)).toMatchObject({ way: 'canceling' });
    await setCancellation(o.ctx, false);
    expect(upgradeOffer(await overview(o.ctx), n)).toMatchObject({ way: 'change' });
    b.fake.setCardFails(s.customer, true);
    await b.fake.advance(s.subscriptionId);
    await b.runJobs();
    expect((await b.state(o.org.id)).state).toBe('past_due');
    expect(upgradeOffer(await overview(o.ctx), n)).toMatchObject({ way: 'unpaid' });
  });

  it('leads to a conversation where no listed plan helps', async () => {
    const o = await createOwner(db, { orgName: '相談' });
    await b.subscribe(o, 'team');
    const team = await overview(o.ctx);
    expect(
      upgradeOffer(
        team,
        need({ limit: 'sites', current: 20, max: 20, plan: 'team', requiredPlan: 'enterprise' }),
      ),
    ).toEqual({ kind: 'contact' });
    expect(
      upgradeOffer(
        team,
        need({ limit: 'sites', current: 500, max: 20, plan: 'team', requiredPlan: null }),
      ),
    ).toEqual({ kind: 'contact' });

    const m = await createOwner(db, { orgName: '個別の契約' });
    await grantManualPlan(db, m.org.id, 'enterprise', null);
    expect(upgradeOffer(await overview(m.ctx), ai('ai_budget_exceeded'))).toEqual({
      kind: 'manual',
    });
  });

  it('offers more AI for every AI limit of the plan', async () => {
    const o = await createOwner(db, { orgName: 'AIの上限' });
    const free = await overview(o.ctx);
    for (const code of ['ai_budget_exceeded', 'ai_free_allowance_exhausted'])
      expect(ai(code).about).toBe('ai');
    expect(ai('ai_free_allowance_unavailable').about).toBe('aiPaid');
    expect(upgradeOffer(free, ai('ai_budget_exceeded'))).toMatchObject({
      plan: { key: 'personal', limits: { aiMonthlyBudgetYen: 500 } },
    });
    await b.subscribe(o, 'personal');
    expect(upgradeOffer(await overview(o.ctx), ai('ai_budget_exceeded'))).toMatchObject({
      way: 'change',
      plan: { key: 'team', limits: { aiMonthlyBudgetYen: 3_000 } },
    });
  });

  it('notices a plan that was bought in another window meanwhile', async () => {
    const o = await createOwner(db, { orgName: '別の画面で申込' });
    const n = need({ limit: 'sites', current: 1, max: 1, plan: 'free', requiredPlan: 'personal' });
    await b.subscribe(o, 'team');
    expect(upgradeOffer(await overview(o.ctx), n)).toEqual({ kind: 'upgraded', plan: 'team' });
  });

  it('offers nothing where this deployment does not sell plans', async () => {
    const o = await createOwner(db, { orgName: '契約の管理なし' });
    b.configure({ BILLING_DRIVER: 'none' });
    try {
      expect(upgradeOffer(await overview(o.ctx), ai('ai_budget_exceeded'))).toEqual({
        kind: 'none',
      });
      const e = await withSystem(db, (tx) => loadEntitlements(tx, o.org.id));
      expect(missingFeature(e, 'removeBadge')).toBeNull();
    } finally {
      b.configure(b.settings);
    }
  });
});

describe('which errors open the prompt', () => {
  it('leaves every other error to the screen', () => {
    for (const reason of [
      null,
      undefined,
      'plan_limit',
      new Error('plan_limit'),
      { code: 'payment_required', message: '未払い', details: { state: 'restricted' } },
      { code: 'contract_ended', message: '終了', details: { state: 'ended' } },
      { code: 'plan_change_scheduled', message: '予約', details: { limit: 'sites' } },
      { code: 'ai_platform_budget', message: 'サービス全体の上限' },
      { code: 'ai_run_budget', message: '1回の上限' },
      { code: 'forbidden', message: '権限' },
      // An error we do not understand is shown as it is
      { code: 'plan_limit', message: '上限', details: null },
      { code: 'plan_limit', message: '上限', details: { limit: 'sites', plan: 'starter' } },
    ])
      expect(upgradeNeed(reason), JSON.stringify(reason)).toBeNull();
  });

  it('says the same as the server, in the language of the person', async () => {
    const o = await createOwner(db, { orgName: '3つの言語' });
    for (const locale of ['ja', 'en', 'ko'] as const) {
      const t = createTranslator(messagesFor(locale), locale);
      const invite = Array.from({ length: 3 }, () => ({ email: uniqueEmail(), role: 'viewer' }));
      const results = await Promise.allSettled(invite.map((i) => inviteMember(o.ctx, i)));
      expect(results.some((r) => r.status === 'rejected')).toBe(true);
      for (const p of [
        () => inviteMember(o.ctx, { email: uniqueEmail(), role: 'viewer' }),
        () => updateOrg(o.ctx, { requirePublishApproval: true }),
      ]) {
        const n = need(await refused(p(), locale));
        if (n.about !== 'plan') throw new Error('unexpected');
        expect(n.message).toBe(planNeedText(t, locale, n.details));
        expect(n.message).not.toMatch(/[{}]|errors\./);
      }
    }
  });

  it('knows a missing feature before someone tries, and is quiet once the plan has it', async () => {
    const o = await createOwner(db, { orgName: '先に知らせる' });
    const missing = async (feature: 'removeBadge' | 'auditLog') =>
      missingFeature(await b.state(o.org.id), feature);
    expect(await missing('removeBadge')).toEqual({
      feature: 'removeBadge',
      plan: 'free',
      requiredPlan: 'personal',
    });
    await b.subscribe(o, 'personal');
    expect(await missing('removeBadge')).toBeNull();
    expect(await missing('auditLog')).toMatchObject({ plan: 'personal', requiredPlan: 'team' });
  });
});

async function site(o: Owner) {
  const r = await createSite(o.ctx, { name: `サイト ${randomUUID().slice(0, 6)}` });
  return r.site.id;
}
