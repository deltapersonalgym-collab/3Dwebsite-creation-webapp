'use client';

import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { Ties } from '../Ties';
import { Leaving, removeDomain } from './Domains';
import { useWhen } from './parts';
import type { Domain, Share } from './types';

/** The domains of an archived site, and the links to its draft that would open again when it is restored */
export function PublicTies({
  base,
  domains,
  shares,
  canPublish,
  canEdit,
}: {
  base: string;
  domains: Pick<Domain, 'id' | 'hostname' | 'isPrimary' | 'successor'>[];
  shares: Pick<Share, 'id' | 'label' | 'emails' | 'expiresAt'>[];
  canPublish: boolean;
  canEdit: boolean;
}) {
  const t = useT();
  const when = useWhen();
  return (
    <>
      <Ties
        title={t('publish.domains.custom')}
        note={t('sites.archived.domains')}
        mayCut={canPublish}
        ties={domains.map((d) => ({
          id: d.id,
          name: d.hostname,
          about: d.isPrimary ? [t('publish.domains.primary')] : [],
          question: {
            title: t('publish.domains.removeTitle', { host: d.hostname }),
            text: <Leaving text={t('sites.archived.domainGoes')} successor={d.successor} />,
            action: t('publish.domains.remove'),
          },
          cut: () => removeDomain(t, base, d),
        }))}
      />
      <Ties
        title={t('publish.shares.region')}
        note={t('sites.archived.shares')}
        mayCut={canEdit}
        ties={shares.map((s) => ({
          id: s.id,
          name: s.label,
          about: [
            t('publish.shares.until', { when: when(s.expiresAt) }),
            s.emails.join(t('publish.listSeparator')),
          ],
          question: {
            title: t('publish.shares.revokeTitle', { name: s.label }),
            text: t('sites.archived.shareGoes'),
            action: t('publish.shares.revokeAction'),
          },
          cut: async () => {
            await apiFetch(`${base}/shares/${s.id}/revoke`, { method: 'POST' });
            return t('publish.shares.revokedNotice');
          },
        }))}
      />
    </>
  );
}
