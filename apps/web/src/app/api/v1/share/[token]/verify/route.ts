import { NextResponse } from 'next/server';
import { getConfig } from '@/server/config';
import { getDb } from '@/server/db/client';
import { api, clientIp, rateLimit, readJson } from '@/server/http';
import { verifyShareCode } from '@/server/services/shares';

/** 確認コードを照合し、閲覧の許可を Cookie に保存する。本文: { email, code } */
export const POST = api<{ token: string }>(async (req, { token }) => {
  await rateLimit(`share-verify-ip:${await clientIp()}`, 20, 600);
  const { cookie } = await verifyShareCode(getDb(), token, await readJson(req));
  const res = NextResponse.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
  res.cookies.set(cookie.name, cookie.value, {
    httpOnly: true,
    sameSite: 'lax',
    secure: getConfig().APP_BASE_URL.startsWith('https://'),
    path: '/',
    expires: cookie.expires,
  });
  return res;
});
