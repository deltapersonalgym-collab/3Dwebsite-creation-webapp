import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { loadEntitlements, missingFeature } from '@/server/billing/entitlements';
import { pageOrg, twoFactorPage } from '@/server/page-auth';
import { inOrg } from '@/server/services/context';
import { getDeletionStatus, listExports } from '@/server/services/org-data';
import { membersWithoutTwoFactor } from '@/server/services/two-factor-policy';
import { SettingsClient } from './SettingsClient';
import { TwoFactorPolicyClient } from './TwoFactorPolicyClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('org.settings.title') };
}

export default async function SettingsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/settings`);
  const { t } = await getT(user);
  const canExport = can(my.role, 'org.export');
  const canSetSecurity = can(my.role, 'org.security');
  const [exports, deletion, withoutTwoFactor, entitlements] = await Promise.all([
    canExport ? listExports(ctx) : Promise.resolve([]),
    getDeletionStatus(ctx),
    canSetSecurity ? membersWithoutTwoFactor(ctx) : Promise.resolve([]),
    inOrg(ctx, (tx) => loadEntitlements(tx, ctx.orgId)),
  ]);
  const requiredFrom = my.org.requireTwoFactorFrom;
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">{t('org.settings.title')}</h1>
      <SettingsClient
        org={{
          id: my.org.id,
          name: my.org.name,
          slug: my.org.slug,
          requirePublishApproval: my.org.requirePublishApproval,
        }}
        canManage={can(my.role, 'org.manage')}
        canExport={canExport}
        isOwner={my.role === 'owner'}
        readOnly={!!ctx.readOnly}
        approvalsMissing={missingFeature(entitlements, 'approvals')}
        exports={exports}
        deletion={deletion}
      >
        <TwoFactorPolicyClient
          orgId={my.org.id}
          canSet={canSetSecurity}
          requiredFrom={requiredFrom?.toISOString() ?? null}
          inForce={!!requiredFrom && requiredFrom <= new Date()}
          selfEnabled={user.twoFactorEnabled}
          missing={withoutTwoFactor}
          readOnly={!!ctx.readOnly}
          setUpHref={twoFactorPage(`/app/${orgSlug}/settings`)}
        />
      </SettingsClient>
    </main>
  );
}
