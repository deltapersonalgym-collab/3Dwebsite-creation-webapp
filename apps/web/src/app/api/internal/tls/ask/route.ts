import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { getConfig } from '@/server/config';
import { getDb } from '@/server/db/client';
import { tlsAllowed } from '@/server/services/domains';

/**
 * 前段のプロキシ（Caddy の on-demand TLS 等）が証明書を発行してよいかを尋ねる窓口。
 * GET ?domain=<ホスト名>、ヘッダー x-tls-ask-token に TLS_ASK_TOKEN。許可なら 200、それ以外は 404。
 */
export const dynamic = 'force-dynamic';

function tokenOk(given: string | null, expected: string | undefined) {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(req: NextRequest) {
  const c = getConfig();
  if (c.CERT_DRIVER !== 'on_demand') return new Response(null, { status: 404 });
  if (!tokenOk(req.headers.get('x-tls-ask-token'), c.TLS_ASK_TOKEN))
    return new Response(null, { status: 403 });
  const domain = req.nextUrl.searchParams.get('domain') ?? '';
  if (!domain || domain.length > 253) return new Response(null, { status: 404 });
  const ok = await tlsAllowed(getDb(), domain);
  return new Response(null, { status: ok ? 200 : 404, headers: { 'cache-control': 'no-store' } });
}
