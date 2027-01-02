/**
 * Recovery codes: a way in when the phone is gone. With 80 random bits each they cannot be guessed or found from their
 * hash, so a plain SHA-256 is enough to store them (as for session tokens) and no counter has to protect them.
 */
import { randomInt } from 'node:crypto';
import { sha256 } from './crypto';

export const RECOVERY_CODE_COUNT = 10;
/** Without i, l, o and u, which are easily misread */
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
const LENGTH = 16;

export function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () =>
    Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)])
      .join('')
      .replace(/.{4}(?=.)/g, '$&-'),
  );
}

/** Same result for every way of writing a code down: capitals, spaces, full-width characters, O for 0, I for 1 */
export function hashRecoveryCode(code: string): string {
  const plain = code
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s-]/g, '')
    .replace(/o/g, '0')
    .replace(/[il]/g, '1');
  return sha256(`recovery-code:${plain}`);
}
