import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db/client';
import { authenticateExtension, siteInfo } from '@/server/extensions/api';
import { api } from '@/server/http';

export const GET = api(async (req: NextRequest) =>
  siteInfo(await authenticateExtension(getDb(), req.headers.get('authorization'))),
);
