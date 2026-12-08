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

function subkey(purpose: string): Buffer {
  const c = getConfig();
  const raw = c.DATA_ENCRYPTION_KEY ?? `development-only:${c.SESSION_SECRET}`;
  const ikm = createHash('sha256').update(raw).digest();
  return Buffer.from(hkdfSync('sha256', ikm, Buffer.alloc(0), `mirai:${purpose}`, 32));
}

const b64 = (b: Buffer) => b.toString('base64url');

/** 秘密を暗号化した文字列にする（v1.<iv>.<暗号文>.<認証タグ>） */
export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', subkey('secretbox'), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1.${b64(iv)}.${b64(ct)}.${b64(cipher.getAuthTag())}`;
}

export function openSecret(sealed: string): string {
  const [v, iv, ct, tag] = sealed.split('.');
  if (v !== 'v1' || !iv || ct === undefined || !tag)
    throw new Error('暗号化された値の形式が不正です');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    subkey('secretbox'),
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString(
    'utf8',
  );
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
  const expected = createHmac('sha256', subkey(`token:${purpose}`))
    .update(body)
    .digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

/** 署名用のランダムな鍵（利用者に一度だけ見せる） */
export const newSigningSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;
