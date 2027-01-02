/**
 * Time-based one-time passwords (RFC 6238), with the parameters every authenticator app supports: SHA-1, six digits,
 * 30 seconds.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const STEP_SECONDS = 30;
const DIGITS = 6;
/** Steps before and after the current one that are accepted: clocks differ, and typing takes time */
const WINDOW = 1;

/** 160 bits, the length of a SHA-1 result (RFC 4226, section 4) */
export const newTotpSecret = (): Buffer => randomBytes(20);

export const totpStep = (at: number = Date.now()): number => Math.floor(at / 1000 / STEP_SECONDS);

export function totpCode(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const n = mac.readUInt32BE(mac[mac.length - 1]! & 15) & 0x7fffffff;
  return String(n % 10 ** DIGITS).padStart(DIGITS, '0');
}

/** The step a code belongs to, or null. The caller has to make sure that no step is used twice */
export function matchTotp(secret: Buffer, code: string, at: number = Date.now()): number | null {
  const given = Buffer.from(code);
  let match: number | null = null;
  for (let step = totpStep(at) - WINDOW; step <= totpStep(at) + WINDOW; step++) {
    const expected = Buffer.from(totpCode(secret, step));
    if (given.length === expected.length && timingSafeEqual(given, expected)) match = step;
  }
  return match;
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 without padding: how authenticator apps take a key */
export function base32(bytes: Uint8Array): string {
  let out = '';
  let value = 0;
  let bits = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[value >>> bits];
      value &= (1 << bits) - 1;
    }
  }
  return bits > 0 ? out + BASE32[value << (5 - bits)] : out;
}

/** What the QR code contains. `issuer` and `account` are the two lines an authenticator app shows */
export function totpUri(secret: Buffer, issuer: string, account: string): string {
  const enc = encodeURIComponent;
  return `otpauth://totp/${enc(issuer)}:${enc(account)}?secret=${base32(secret)}&issuer=${enc(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}
