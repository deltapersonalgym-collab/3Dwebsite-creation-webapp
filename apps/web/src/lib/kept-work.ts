/**
 * Says that this browser keeps a site made without an account. The site itself lies in IndexedDB,
 * which only scripts can ask, and only after a while. The cookie lets the server and the sign-up
 * page know at once.
 */
export const KEPT_WORK_COOKIE = 'vx_kept';

/** Leads somebody with an account to the site they have made without it (app/app/page.tsx). */
export const TAKE_WORK = '/app?new=1';
export const LOG_IN_WITH_WORK = `/login?next=${encodeURIComponent(TAKE_WORK)}`;

export const hasKeptWork = () =>
  document.cookie.split('; ').some((c) => c === `${KEPT_WORK_COOKIE}=1`);

export function noteKeptWork(kept: boolean) {
  const age = kept ? 400 * 24 * 3600 : 0;
  document.cookie = `${KEPT_WORK_COOKIE}=${kept ? 1 : ''}; path=/; max-age=${age}; samesite=lax`;
}
