/**
 * 保存する秘密の暗号化（AES-256-GCM）と、URL に載せるトークンの署名（HMAC-SHA256）。
 * 鍵は DATA_ENCRYPTION_KEY から用途ごとに導出する（開発・試験では SESSION_SECRET から作る）。
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { getConfig } from '../config';

/**
 * Root keys: the current one first, then the one it replaced (DATA_ENCRYPTION_KEY_PREVIOUS, set only while the key is
 * being changed). New values always use the first; reading tries both.
 */
function rootKeys(): Buffer[] {
  const c = getConfig();
  const raw = [c.DATA_ENCRYPTION_KEY ?? `development-only:${c.SESSION_SECRET}`];
  if (c.DATA_ENCRYPTION_KEY_PREVIOUS) raw.push(c.DATA_ENCRYPTION_KEY_PREVIOUS);
  return raw.map((r) => createHash('sha256').update(r).digest());
}

const derive = (root: Buffer, purpose: string) =>
  Buffer.from(hkdfSync('sha256', root, Buffer.alloc(0), `mirai:${purpose}`, 32));
const subkey = (purpose: string) => derive(rootKeys()[0]!, purpose);

const b64 = (b: Buffer) => b.toString('base64url');

/** 秘密を暗号化した文字列にする（v1.<iv>.<暗号文>.<認証タグ>） */
export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', subkey('secretbox'), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1.${b64(iv)}.${b64(ct)}.${b64(cipher.getAuthTag())}`;
}

function openWith(key: Buffer, [iv, ct, tag]: [string, string, string], aad?: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), {
    authTagLength: 16,
  });
  if (aad !== undefined) decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]);
}

function openShared(sealed: string): { plain: string; outdated: boolean } {
  const [v, iv, ct, tag] = sealed.split('.');
  if (v !== 'v1' || !iv || ct === undefined || !tag)
    throw new Error('暗号化された値の形式が不正です');
  const [current, previous] = rootKeys().map((r) => derive(r, 'secretbox'));
  try {
    return { plain: openWith(current!, [iv, ct, tag]).toString('utf8'), outdated: false };
  } catch (err) {
    if (!previous) throw err;
    return { plain: openWith(previous, [iv, ct, tag]).toString('utf8'), outdated: true };
  }
}

export const openSecret = (sealed: string): string => openShared(sealed).plain;

/** The same secret sealed with the current key, or null if it already is */
export function resealSecret(sealed: string): string | null {
  const { plain, outdated } = openShared(sealed);
  return outdated ? sealSecret(plain) : null;
}

/** Names the root key a value was sealed with, without saying anything about the key */
const keyId = (root: Buffer) =>
  createHmac('sha256', root).update('mirai:key-id').digest('hex').slice(0, 8);

/**
 * Seals a secret that belongs to one row: `v2.<key id>.<iv>.<ciphertext>.<tag>`. `owner` is authenticated along with
 * it, so a value copied into the row of another user cannot be opened there.
 */
export function sealOwned(purpose: string, owner: string, plain: Buffer): string {
  const root = rootKeys()[0]!;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derive(root, purpose), iv);
  cipher.setAAD(Buffer.from(owner));
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return `v2.${keyId(root)}.${b64(iv)}.${b64(ct)}.${b64(cipher.getAuthTag())}`;
}

/** `outdated`: sealed with the previous key; the caller should store it again with sealOwned() */
export function openOwned(
  purpose: string,
  owner: string,
  sealed: string,
): { plain: Buffer; outdated: boolean } {
  const [v, id, iv, ct, tag] = sealed.split('.');
  if (v !== 'v2' || !id || !iv || ct === undefined || !tag)
    throw new Error('unknown format of a sealed value');
  const roots = rootKeys();
  const index = roots.findIndex((r) => keyId(r) === id);
  if (index < 0) throw new Error(`sealed with another key (${id})`);
  return {
    plain: openWith(derive(roots[index]!, purpose), [iv, ct, tag], owner),
    outdated: index > 0,
  };
}

/** As resealSecret(), for values of sealOwned() */
export function resealOwned(purpose: string, owner: string, sealed: string): string | null {
  const { plain, outdated } = openOwned(purpose, owner, sealed);
  return outdated ? sealOwned(purpose, owner, plain) : null;
}

/** 改ざんできないトークン（内容は読める。秘密は入れない） */
export function signToken(purpose: string, payload: Record<string, unknown>): string {
  const body = b64(Buffer.from(JSON.stringify(payload)));
  const mac = b64(
    createHmac('sha256', subkey(`token:${purpose}`))
      .update(body)
      .digest(),
  );
  return `${body}.${mac}`;
}

export function verifyToken<T>(purpose: string, token: string): T | null {
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const got = Buffer.from(mac, 'base64url');
  const valid = rootKeys().some((root) => {
    const expected = createHmac('sha256', derive(root, `token:${purpose}`))
      .update(body)
      .digest();
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
  if (!valid) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

/** 署名用のランダムな鍵（利用者に一度だけ見せる） */
export const newSigningSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;
