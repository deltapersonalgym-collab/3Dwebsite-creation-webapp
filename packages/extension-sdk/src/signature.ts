/**
 * イベントの署名の確認と、ブロックの文脈（公開ページの枠に渡す ?mx=）の確認。
 * どちらも拡張の秘密鍵（登録時に一度だけ表示される mxs_…）で HMAC-SHA256 を計算する。
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ExtensionEvent } from './events';
import type { SettingValues } from './manifest';

export const SIGNATURE_HEADER = 'x-mirai-signature';
export const EVENT_HEADER = 'x-mirai-event';
export const DELIVERY_HEADER = 'x-mirai-delivery';
/** 公開ページの枠の URL に付く、署名したブロックの文脈のクエリ名 */
export const BLOCK_CONTEXT_PARAM = 'mx';

export class SignatureError extends Error {
  constructor(
    message: string,
    public readonly code: 'missing' | 'malformed' | 'mismatch' | 'expired',
  ) {
    super(message);
    this.name = 'SignatureError';
  }
}

const hmacHex = (secret: string, data: string) =>
  createHmac('sha256', secret).update(data).digest('hex');

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** 署名の値（t=<UNIX秒>,v1=<HMAC-SHA256(秘密鍵, "<t>.<本文>")>）を作る。試験で使う */
export function signWebhook(
  secret: string,
  body: string,
  timestamp = Math.floor(Date.now() / 1000),
) {
  return `t=${timestamp},v1=${hmacHex(secret, `${timestamp}.${body}`)}`;
}

type HeaderBag =
  | Headers
  | Record<string, string | string[] | undefined>
  | { get(name: string): string | null };

function header(h: HeaderBag, name: string): string | undefined {
  if (typeof (h as Headers).get === 'function') return (h as Headers).get(name) ?? undefined;
  const r = h as Record<string, string | string[] | undefined>;
  const v = r[name] ?? r[Object.keys(r).find((k) => k.toLowerCase() === name) ?? ''];
  return Array.isArray(v) ? v[0] : v;
}

export interface VerifyOptions {
  /** 許す時刻のずれ（秒）。既定 300 */
  toleranceSec?: number;
  /** 試験用の現在時刻（ミリ秒） */
  now?: number;
}

/**
 * 届いたイベントの署名を確かめ、本文を読む。本文は受け取ったままの文字列（JSON.parse する前）を渡す。
 * @throws SignatureError 署名がない・形式が違う・一致しない・古すぎる
 */
export function verifyWebhook(
  secret: string,
  rawBody: string,
  headers: HeaderBag,
  opts: VerifyOptions = {},
): ExtensionEvent {
  const sig = header(headers, SIGNATURE_HEADER);
  if (!sig) throw new SignatureError('署名（X-Mirai-Signature）がありません', 'missing');
  const parts = Object.fromEntries(
    sig.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1)
    throw new SignatureError('署名の形式が正しくありません', 'malformed');
  if (!safeEqualHex(parts.v1, hmacHex(secret, `${t}.${rawBody}`)))
    throw new SignatureError('署名が一致しません（秘密鍵か本文が違います）', 'mismatch');
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (Math.abs(now - t) > (opts.toleranceSec ?? 300))
    throw new SignatureError('署名の時刻が古すぎます（再送の攻撃を防ぐため断ります）', 'expired');
  return JSON.parse(rawBody) as ExtensionEvent;
}

/** 公開ページの枠に渡されるブロックの文脈 */
export interface BlockContext {
  installationId: string;
  siteId: string;
  /** manifest の blocks[].id */
  blockId: string;
  /** ページ上のブロック（セクション）の ID。同じページに複数置かれたときに区別する */
  sectionId: string;
  /** ブロックの設定と導入の設定（secret の項目は含まない） */
  settings: SettingValues;
  /** 署名した時刻（UNIX 秒） */
  issuedAt: number;
}

interface Wire {
  v: 1;
  i: string;
  s: string;
  b: string;
  k: string;
  st: SettingValues;
  t: number;
}

/** ブロックの文脈に署名する（プラットフォームが使う。試験にも使える） */
export function signBlockContext(secret: string, ctx: BlockContext): string {
  const wire: Wire = {
    v: 1,
    i: ctx.installationId,
    s: ctx.siteId,
    b: ctx.blockId,
    k: ctx.sectionId,
    st: ctx.settings,
    t: ctx.issuedAt,
  };
  const body = Buffer.from(JSON.stringify(wire)).toString('base64url');
  return `${body}.${hmacHex(secret, `mx1.${body}`)}`;
}

/**
 * 枠の URL の ?mx= を確かめて読む。公開ページは保存されて再表示されるため、既定で2日以内の署名を受け付ける。
 * @throws SignatureError
 */
export function verifyBlockContext(
  secret: string,
  token: string | null | undefined,
  opts: { maxAgeSec?: number; now?: number } = {},
): BlockContext {
  if (!token) throw new SignatureError('ブロックの文脈（mx）がありません', 'missing');
  const [body, mac] = token.split('.');
  if (!body || !mac)
    throw new SignatureError('ブロックの文脈の形式が正しくありません', 'malformed');
  if (!safeEqualHex(mac, hmacHex(secret, `mx1.${body}`)))
    throw new SignatureError('ブロックの文脈の署名が一致しません', 'mismatch');
  let w: Wire;
  try {
    w = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Wire;
  } catch {
    throw new SignatureError('ブロックの文脈の形式が正しくありません', 'malformed');
  }
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (now - w.t > (opts.maxAgeSec ?? 2 * 24 * 3600))
    throw new SignatureError('ブロックの文脈が古すぎます', 'expired');
  return {
    installationId: w.i,
    siteId: w.s,
    blockId: w.b,
    sectionId: w.k,
    settings: w.st ?? {},
    issuedAt: w.t,
  };
}
