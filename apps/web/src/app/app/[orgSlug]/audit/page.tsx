import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { UpgradeButton } from '@/components/UpgradePrompt';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { loadEntitlements, missingFeature } from '@/server/billing/entitlements';
import { AppError } from '@/server/errors';
import { localizeError } from '@/server/i18n-errors';
import { pageOrg } from '@/server/page-auth';
import { listAuditEvents } from '@/server/services/audit-log';
import { inOrg } from '@/server/services/context';
import { listMembers } from '@/server/services/members';
import { listSites } from '@/server/services/sites';
import { AuditClient } from './AuditClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('org.audit.title') };
}

export default async function AuditPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/audit`);
  const { t, locale } = await getT(user);
  if (!can(my.role, 'audit.view')) notFound();
  const [first, sites, { members }, entitlements] = await Promise.all([
    // Not in the plan, or the contract has ended: the page says so
    listAuditEvents(ctx, {}).catch((e: unknown) => {
      if (e instanceof AppError && e.status === 402) return e;
      throw e;
    }),
    listSites(ctx),
    listMembers(ctx),
    inOrg(ctx, (tx) => loadEntitlements(tx, ctx.orgId)),
  ]);
  const missing = missingFeature(entitlements, 'auditLog');
  return (
    <main className="adm-main">
      <div className="adm-pagehead">
        <div>
          <h1 className="adm-h1">{t('org.audit.title')}</h1>
          <p className="adm-muted">{t('org.audit.lead')}</p>
        </div>
      </div>
      {first instanceof AppError ? (
        <div className="adm-stack" data-testid="audit-blocked">
          <p>{localizeError(locale, first.code, first.message, first.details)}</p>
          {missing && (
            <div>
              <UpgradeButton orgId={my.org.id} need={missing}>
                {t('upgrade.see')}
              </UpgradeButton>
            </div>
          )}
        </div>
      ) : (
        <AuditClient
          orgId={my.org.id}
          initial={first}
          sites={sites.map((s) => ({ id: s.id, name: s.name }))}
          missing={missing}
          people={Object.fromEntries(members.map((m) => [m.userId, m.displayName]))}
        />
      )}
    </main>
  );
}
