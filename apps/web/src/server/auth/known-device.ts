/**
 * Browsers that have logged in before ("device cookies"). Such a browser has its own budget of wrong passwords. A
 * stranger who keeps trying passwords for an address can therefore only use up the budget of unknown browsers: the
 * owner still gets in from their own. The cookie is no login and opens nothing.
 */
import { signToken, verifyToken } from '../crypto/secrets';
import { randomToken, sha256 } from './crypto';

export const DEVICE_COOKIE_DAYS = 365;
/** Several accounts may be used in one browser */
const MAX_ACCOUNTS = 5;

interface Device {
  id: string;
  accounts: string[];
}

/** Stands for an e-mail address in counters and cookies, so that neither stores addresses that somebody typed */
export const accountKey = (email: string): string =>
  sha256(`account:${email.trim().toLowerCase()}`).slice(0, 32);

const read = (cookie: string | undefined) =>
  cookie ? verifyToken<Device>('known-device', cookie) : null;

/** The id of this browser if it has logged in to this account before */
export function knownDevice(cookie: string | undefined, email: string): string | null {
  const d = read(cookie);
  return d?.accounts.includes(accountKey(email)) ? d.id : null;
}

/** The new cookie value after a login */
export function rememberDevice(cookie: string | undefined, email: string): string {
  const d = read(cookie);
  const key = accountKey(email);
  return signToken('known-device', {
    id: d?.id ?? randomToken(16),
    accounts: [key, ...(d?.accounts ?? []).filter((a) => a !== key)].slice(0, MAX_ACCOUNTS),
  } satisfies Device);
}
