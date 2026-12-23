'use client';

import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

/**
 * These pages have no side menu. Somebody who is sent here because an organization demands two-factor authentication
 * may have no other page they can open, and still has to be able to log out.
 */
export function LogOutButton() {
  const t = useT();
  return (
    <button
      type="button"
      className="adm-btn adm-btn--small adm-btn--ghost"
      onClick={async () => {
        await apiFetch('/api/v1/auth/logout', { body: {} });
        window.location.assign('/login');
      }}
    >
      {t('auth.logout')}
    </button>
  );
}
