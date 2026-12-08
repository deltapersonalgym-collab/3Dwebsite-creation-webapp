import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db/client';
import { analyticsForExtension, authenticateExtension } from '@/server/extensions/api';
import { api } from '@/server/http';

export const GET = api(async (req: NextRequest) =>
  analyticsForExtension(
    await authenticateExtension(getDb(), req.headers.get('authorization')),
    req.nextUrl.searchParams,
  ),
);
