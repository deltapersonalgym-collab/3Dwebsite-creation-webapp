import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db/client';
import { issueAccessToken } from '@/server/extensions/api';
import { api, readJson } from '@/server/http';

/** 拡張の id と秘密鍵（Basic 認証）で、導入ごとのアクセスの鍵（1時間）を発行する */
export const POST = api(async (req: NextRequest) =>
  issueAccessToken(getDb(), req.headers.get('authorization'), await readJson(req)),
);
