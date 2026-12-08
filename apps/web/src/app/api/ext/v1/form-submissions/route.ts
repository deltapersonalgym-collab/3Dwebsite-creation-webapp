import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db/client';
import { authenticateExtension, listSubmissionsForExtension } from '@/server/extensions/api';
import { api } from '@/server/http';

export const GET = api(async (req: NextRequest) =>
  listSubmissionsForExtension(
    await authenticateExtension(getDb(), req.headers.get('authorization')),
    req.nextUrl.searchParams,
  ),
);
