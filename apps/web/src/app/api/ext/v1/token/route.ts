import type { NextRequest } from 'next/server';
import { getConfig } from '@/server/config';
import { getDb } from '@/server/db/client';
import { issueAccessToken } from '@/server/extensions/api';
import { api, clientIpFrom, rateLimit, readJson } from '@/server/http';
import { visitorNetwork } from '@/server/net/public-request';

/** 拡張の id と秘密鍵（Basic 認証）で、導入ごとのアクセスの鍵（1時間）を発行する */
export const POST = api(async (req: NextRequest) => {
  const ip = visitorNetwork(clientIpFrom(req.headers, getConfig().CLIENT_IP_HEADER));
  await rateLimit(`ext-token-ip:${ip}`, 600, 60);
  return issueAccessToken(getDb(), req.headers.get('authorization'), await readJson(req));
});
