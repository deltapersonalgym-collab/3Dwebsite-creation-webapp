import type { Metadata } from 'next';
import Link from 'next/link';
import { withParts } from '@/components/withParts';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { extensionApiBase } from '@/server/services/extensions';
import { DeveloperClient } from './DeveloperClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('extend.developer.title') };
}

export default async function DeveloperExtensionsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { my, user } = await pageOrg(orgSlug, `/app/${orgSlug}/extensions`);
  const { t } = await getT(user);
  return (
    <main className="adm-main">
      <div className="adm-pagehead">
        <div>
          <h1 className="adm-h1">{t('extend.developer.title')}</h1>
          <p className="adm-muted">
            {withParts(t('extend.developer.lead'), {
              support: <Link href={`/app/${orgSlug}/support`}>{t('org.support.title')}</Link>,
            })}
          </p>
        </div>
      </div>
      {can(my.role, 'extensions.develop') ? (
        <DeveloperClient orgId={my.org.id} apiBase={extensionApiBase()} />
      ) : (
        <p>{t('extend.developer.forbidden')}</p>
      )}
    </main>
  );
}
