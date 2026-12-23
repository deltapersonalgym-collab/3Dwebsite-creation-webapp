import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UI_LOCALES } from '@/i18n/locales';
import { planRows } from '@/i18n/plan-text';
import { rowsOf } from '@/marketing/pricing/rows';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import { billingAccounts } from '../db/schema';
import { withSystem } from '../db/tenant';
import type { AppError } from '../errors';
import { localizeError } from '../i18n-errors';
import { BILLING_MAILS, billingMail, type BillingMailKind } from '../mail/billing';
import { listAuditEvents } from '../services/audit-log';
import { getBillingOverview } from '../services/billing';
import { createSite } from '../services/sites';
import { textsFor, translatorFor } from '../texts';
import { getPublicPlans } from './public-plans';

/** A product without AI (AI_DRIVER=none) does not speak of it: not in its plans, not in its mails, not in its errors */

const AI = /\bAI(?![a-z])/;
let b: BillingFixture;
beforeAll(async () => {
  b = await startBilling();
});
afterAll(() => b.stop());

/** The same with AI and without it. What is true only without it would say nothing otherwise */
async function both<T>(look: () => Promise<T>): Promise<{ usual: T; without: T }> {
  const usual = await look();
  b.configure({ AI_DRIVER: 'none' });
  try {
    return { usual, without: await look() };
  } finally {
    b.configure({ AI_DRIVER: undefined });
  }
}

describe('a product without AI', () => {
  it('has no line about it in its plans', async () => {
    const o = await createOwner(b.db, { orgName: 'AI のない組織' });
    const { usual, without } = await both(async () => {
      const overview = await getBillingOverview(o.ctx);
      const lines: string[] = [];
      for (const locale of UI_LOCALES) {
        const t = translatorFor(locale);
        const listed = await getPublicPlans(locale);
        for (const p of [...overview.plans, ...listed])
          lines.push(...planRows(t, locale, p).map((r) => r.name));
        lines.push(...listed.flatMap((p) => rowsOf(p, locale).map(([key]) => key)));
        lines.push(JSON.stringify(textsFor(locale).org.billing.explain));
      }
      return {
        amounts: [overview.account, ...overview.plans].map((x) => x.limits.aiMonthlyBudgetYen),
        others: overview.plans.map((p) => p.limits.sites),
        lines,
      };
    });
    expect(usual.amounts).toEqual([0, 0, 500, 3_000, 20_000]);
    expect(usual.lines.filter((l) => l === 'ai')).toHaveLength(4 * UI_LOCALES.length);
    expect(usual.lines.join('\n')).toMatch(AI);

    expect(new Set(without.amounts)).toEqual(new Set([null]));
    expect(without.lines).not.toContain('ai');
    expect(without.lines.join('\n')).not.toMatch(AI);
    // The rest is as it was
    expect(without.others).toEqual(usual.others);
    expect(usual.lines.length - without.lines.length).toBe(12 * UI_LOCALES.length);
  });

  it('writes its mails about the contract without it', async () => {
    const to = { name: '田中', org: '青木建築', url: 'http://127.0.0.1:3999/app/aoki/billing' };
    // Every fact that any of them uses
    const facts = {
      ...{ plan: 'Team', from: 'Personal', to: 'Team', over: 'サイト 5件', restarted: true },
      ...{ prorated: true, refunded: 1_980, days: 7, free: true, sites: 2, assets: 9 },
      ...{ renewsAt: new Date(), endsAt: new Date(), until: new Date(), purgeAfter: new Date() },
      at: new Date(),
    };
    const { usual, without } = await both(async () =>
      (Object.keys(BILLING_MAILS) as BillingMailKind[]).flatMap((kind) =>
        UI_LOCALES.map((l) => {
          const { subject, text } = billingMail(kind, l, to, facts as never);
          return `${kind} ${l}\n${subject}\n${text}`;
        }),
      ),
    );
    const speaking = usual.filter((m) => AI.test(m)).map((m) => m.split('\n')[0]);
    expect(speaking).toEqual(
      ['payment_failed', 'payment_recovered', 'restricted'].flatMap((kind) =>
        UI_LOCALES.map((l) => `billing.${kind} ${l}`),
      ),
    );
    expect(without.filter((m) => AI.test(m))).toEqual([]);
    // No gap where it stood
    for (const m of without) expect(m).not.toMatch(/・・|··| {2}|undefined/);
    const paused = (l: string) => without.find((m) => m.startsWith(`billing.restricted ${l}`));
    expect(paused('ja')).toContain('公開・サイト等の追加を停止しました');
    expect(paused('en')).toContain('so publishing and additions are paused');
    expect(paused('ko')).toContain('공개·사이트 등의 추가를 중지했습니다');
  });

  it('says why something is paused without it', async () => {
    const o = await createOwner(b.db, { orgName: '未払いの組織' });
    await withSystem(b.db, (tx) =>
      tx.insert(billingAccounts).values({
        orgId: o.org.id,
        plan: 'personal',
        stripeSubscriptionId: 'sub_without_ai',
        subscriptionStatus: 'past_due',
        pastDueSince: new Date(Date.now() - 10 * 86_400_000),
      }),
    );
    const { usual, without } = await both(async () => {
      const refused = await createSite(o.ctx, { name: '追加' }).catch((e: AppError) => e);
      const { code, message, details } = refused as AppError;
      expect(code).toBe('payment_required');
      return UI_LOCALES.map((l) => localizeError(l, code, message, details));
    });
    for (const text of usual) expect(text).toMatch(AI);
    for (const text of without) expect(text).not.toMatch(AI);
    expect(without[0]).toBe(
      'お支払いを確認できないため、公開・追加を止めています。「契約・請求」で支払い方法を更新してください',
    );
  });

  it('offers no choice of its entries in the audit log', async () => {
    const o = await createOwner(b.db, { orgName: '履歴の組織' });
    await b.subscribe(o, 'team');
    const { usual, without } = await both(async () =>
      (await listAuditEvents(o.ctx, {})).categories.map((c) => c.key),
    );
    expect(usual).toContain('ai');
    expect(without).toEqual(usual.filter((key) => key !== 'ai'));
  });
});
