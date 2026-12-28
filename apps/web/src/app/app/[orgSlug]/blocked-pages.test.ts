/** What the pages show while the contract or a scheduled deletion refuses their subject. The checks are the real ones */
import { eq } from 'drizzle-orm';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { UiLocale } from '@/i18n/locales';
import { billingAccounts, organizations } from '@/server/db/schema';
import { withSystem } from '@/server/db/tenant';
import { resolveOrgContext } from '@/server/services/context';
import { createSite } from '@/server/services/sites';
import { startBilling, type BillingFixture } from '../../../../test/billing-fixture';
import { createOwner } from '../../../../test/factories';
import AuditPage from './audit/page';
import NewSitePage from './new/page';

const signedIn = vi.hoisted(() => ({ org: {} as object, locale: 'ja' as UiLocale }));
vi.mock('next/headers', () => ({ cookies: async () => new Map() }));
vi.mock('@/server/page-auth', async (original) => ({
  ...(await original<typeof import('@/server/page-auth')>()),
  pageOrg: async () => signedIn.org,
}));
vi.mock('@/i18n/server', async () => {
  const { translatorFor } = await import('@/server/texts');
  return { getT: async () => ({ locale: signedIn.locale, t: translatorFor(signedIn.locale) }) };
});

let b: BillingFixture;
beforeAll(async () => {
  b = await startBilling();
});
afterAll(() => b.stop());

type Owner = Awaited<ReturnType<typeof createOwner>>;
const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000);

async function onTeam(values: Partial<typeof billingAccounts.$inferInsert>, sites = 0) {
  const o = await createOwner(b.db, { orgName: '追加できない組織' });
  await b.subscribe(o, 'team');
  for (let i = 0; i < sites; i++) await createSite(o.ctx, { name: `サイト${i}` });
  await withSystem(b.db, (tx) =>
    tx.update(billingAccounts).set(values).where(eq(billingAccounts.orgId, o.org.id)),
  );
  return o;
}

async function toBeDeleted() {
  const o = await createOwner(b.db, { orgName: '削除の予定' });
  await withSystem(b.db, (tx) =>
    tx
      .update(organizations)
      .set({ deletionRequestedAt: new Date(), deletionScheduledFor: daysFromNow(30) })
      .where(eq(organizations.id, o.org.id)),
  );
  return o;
}

async function open(Page: typeof NewSitePage, { user, org }: Owner, locale: UiLocale = 'ja') {
  const ctx = await resolveOrgContext(b.db, user.id, org.id, 'org.view');
  Object.assign(signedIn, { locale, org: { user, ctx, my: { org, role: ctx.role } } });
  const params = Promise.resolve({ orgSlug: org.slug });
  return renderToStaticMarkup(await Page({ params, searchParams: Promise.resolve({}) }));
}

describe('a new site', () => {
  it('says why nothing can be added, and leads to the plan', async () => {
    const unpaid = await onTeam({ subscriptionStatus: 'past_due', pastDueSince: daysFromNow(-8) });
    const ended = await onTeam({ subscriptionStatus: 'canceled', endedAt: daysFromNow(-1) });
    const smaller = await onTeam({ scheduledPlan: 'personal', scheduledAt: daysFromNow(20) }, 3);
    for (const [o, reason] of [
      [unpaid, 'お支払いを確認できないため、公開・AI・追加を止めています'],
      [ended, '契約が終了しているため、この操作はできません'],
      [smaller, 'Personalプランの上限を超える追加はできません'],
    ] as const) {
      const html = await open(NewSitePage, o);
      expect(html).toContain(reason);
      expect(html).toContain(`href="/app/${o.org.slug}/billing">契約・請求を開く`);
    }
    expect(await open(NewSitePage, smaller, 'ko')).toContain(
      'Personal 요금제로의 변경이 예약되어 있어',
    );
  });

  it('leads to the settings while the organization is going to be deleted', async () => {
    const o = await toBeDeleted();
    expect(await open(NewSitePage, o)).toContain(
      '組織の削除が予定されているため、この操作はできません',
    );
    const html = await open(NewSitePage, o, 'en');
    expect(html).toContain('This organization is scheduled for deletion');
    expect(html).toContain(`href="/app/${o.org.slug}/settings">Open settings`);
    expect(html).not.toContain('/billing');
  });
});

it('the audit log says why it is closed, also before a deletion', async () => {
  const ended = await onTeam({ subscriptionStatus: 'canceled', endedAt: daysFromNow(-1) });
  expect(await open(AuditPage, ended)).toContain('契約が終了しているため、この操作はできません');
  expect(await open(AuditPage, await toBeDeleted())).toContain(
    '組織の削除が予定されているため、この操作はできません',
  );
});
