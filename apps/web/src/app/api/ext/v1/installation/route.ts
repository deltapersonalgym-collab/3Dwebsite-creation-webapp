import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db/client';
import { authenticateExtension, installationInfo } from '@/server/extensions/api';
import { api } from '@/server/http';

export const GET = api(async (req: NextRequest) =>
  installationInfo(await authenticateExtension(getDb(), req.headers.get('authorization'))),
);
