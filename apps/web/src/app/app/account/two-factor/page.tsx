import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { safeNext } from '@/lib/safe-next';
import { getConfig, operatorsNeedTwoFactor } from '@/server/config';
import { getDb } from '@/server/db/client';
import { pageUser, twoFactorPage } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';
import { addressConfirmed, twoFactorStatus } from '@/server/services/two-factor';
import { AccountShell } from '../AccountShell';
import { TwoFactorClient } from './TwoFactorClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('security.twoFactor.title') };
}

/**
 * Where two-factor login is set up and managed. Organizations and the operator pages send people here first when they
 * demand it, and `next` leads back. The page itself needs nothing but a login.
 */
export default async function TwoFactorPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: raw } = await searchParams;
  const next = raw === undefined ? '/app/account' : safeNext(raw);
  const user = await pageUser(twoFactorPage(next));
  const { t, dt } = await getT(user);
  const [orgs, status] = await Promise.all([
    listMyOrgs(getDb(), user.id),
    twoFactorStatus(getDb(), user.id),
  ]);
  const now = new Date();
  const requiredBy = orgs.flatMap(({ org }) =>
    org.requireTwoFactorFrom ? [{ name: org.name, from: org.requireTwoFactorFrom }] : [],
  );
  const reasons = requiredBy.map(({ name, from }) =>
    from <= now
      ? t('security.twoFactor.requiredNow', { org: name })
      : t('security.twoFactor.requiredFrom', { org: name, date: dt(from, { style: 'long' }) }),
  );
  if (user.platformRole === 'operator' && operatorsNeedTwoFactor(getConfig()))
    reasons.push(t('security.twoFactor.requiredForOperators'));

  return (
    <AccountShell user={user} orgs={orgs} title={t('security.twoFactor.title')} below>
      <TwoFactorClient
        email={user.email}
        confirmFirst={!addressConfirmed(user)}
        next={next}
        enabledAt={status.enabledAt?.toISOString() ?? null}
        codesLeft={status.recoveryCodesLeft}
        reasons={reasons}
        closedWithout={requiredBy.filter((r) => r.from <= now).map((r) => r.name)}
      />
    </AccountShell>
  );
}
