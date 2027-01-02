'use client';

import { useT } from '@/i18n/client';
import { useArchive } from '../../useArchive';

/** Takes an archived site back into use. The page around it then shows the site again. */
export function RestoreSite({ orgId, siteId }: { orgId: string; siteId: string }) {
  const t = useT();
  const { set, error, busy, element } = useArchive(orgId);
  return (
    <div className="adm-stack site-restore">
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      <button
        type="button"
        className="adm-btn adm-btn--primary"
        disabled={busy}
        onClick={() => void set(siteId, false)}
      >
        {t('sites.archived.restore')}
      </button>
      {element}
    </div>
  );
}
