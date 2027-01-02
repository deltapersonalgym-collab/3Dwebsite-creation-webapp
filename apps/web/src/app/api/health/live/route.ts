import { NextResponse } from 'next/server';
import { getConfig } from '@/server/config';

export const dynamic = 'force-dynamic';

/**
 * For whatever decides if visitors are sent to this process: only whether it answers. When the database or the storage
 * is down, published sites go on from what this process remembers, so it must keep getting requests. The state of
 * everything is in /api/health.
 */
export function GET() {
  return NextResponse.json(
    { status: 'ok', version: getConfig().APP_VERSION },
    { headers: { 'cache-control': 'no-store' } },
  );
}
