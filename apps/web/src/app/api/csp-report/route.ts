import type { NextRequest } from 'next/server';
import { readTextLimited } from '@/server/body-limit';
import { mayLogReport, parseCspReports } from '@/server/csp-report';
import { log } from '@/server/log';

/**
 * Browsers post violations of the page policy here (`report-uri` in server/security-headers.ts). The answer is always
 * empty: a report changes nothing and nobody waits for the result.
 */
export const dynamic = 'force-dynamic';

const MAX_BYTES = 16 * 1024;

export async function POST(req: NextRequest) {
  const raw = await readTextLimited(req, MAX_BYTES).catch(() => '');
  for (const violation of parseCspReports(raw)) {
    if (mayLogReport()) log.warn('csp.violation', { ...violation });
  }
  return new Response(null, { status: 204 });
}
