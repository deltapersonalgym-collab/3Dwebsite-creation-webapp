import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db/client';
import { authenticateExtension, putFactFromExtension } from '@/server/extensions/api';
import { api, readJson } from '@/server/http';

/** 事業情報を「未確認」として登録・更新する（担当者の確認を待つ） */
export const PUT = api<{ key: string }>(async (req: NextRequest, { key }) =>
  putFactFromExtension(
    await authenticateExtension(getDb(), req.headers.get('authorization')),
    key,
    await readJson(req),
  ),
);
