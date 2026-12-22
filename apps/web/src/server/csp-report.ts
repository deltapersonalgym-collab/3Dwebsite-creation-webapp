/**
 * Reports of Content-Security-Policy violations that browsers send to /api/csp-report (`report-uri`).
 *
 * Anybody can send a report, and the addresses in it can contain secrets (?token=… of a password reset, the token in
 * /share/<token>). Only the parts that are needed to find the cause are kept, and the number of log lines is limited.
 */
export interface CspViolation {
  directive: string;
  /** Origin of the blocked resource, or a keyword such as `inline`, `eval`, `blob` */
  blocked: string;
  /** Path of the page without the query and without tokens */
  page: string;
  source: string;
  line: number | null;
  disposition: string;
}

const MAX_REPORTS = 10;
const text = (v: unknown, max = 120) =>
  typeof v === 'string'
    ? v
        .replace(/[^\x20-\x7e]/g, '')
        .trim()
        .slice(0, max)
    : '';

function parsed(v: unknown): URL | null {
  try {
    return typeof v === 'string' ? new URL(v) : null;
  } catch {
    return null;
  }
}

function pagePath(v: unknown): string {
  const url = parsed(v);
  return url ? text(url.pathname.replace(/^\/share\/[^/]+/, '/share/[token]')) : '';
}

function origin(v: unknown): string {
  const url = parsed(v);
  if (!url) return text(v, 40);
  return url.origin === 'null' ? url.protocol.replace(':', '') : text(url.origin);
}

function source(v: unknown): string {
  const url = parsed(v);
  return url && url.origin !== 'null' ? text(`${url.origin}${url.pathname}`) : text(v, 40);
}

/** Reads `application/csp-report` and `application/reports+json`. Anything else gives an empty list */
export function parseCspReports(raw: string): CspViolation[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const items = Array.isArray(data) ? data.slice(0, MAX_REPORTS) : [data];
  return items.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const o = item as Record<string, unknown>;
    const body = (o['csp-report'] ?? (o.type === 'csp-violation' ? o.body : null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') return [];
    const line = body['line-number'] ?? body.lineNumber;
    const directive = text(
      body['effective-directive'] ?? body.effectiveDirective ?? body['violated-directive'],
      60,
    );
    if (!directive) return [];
    return [
      {
        directive,
        blocked: origin(body['blocked-uri'] ?? body.blockedURL),
        page: pagePath(body['document-uri'] ?? body.documentURL),
        source: source(body['source-file'] ?? body.sourceFile),
        line: typeof line === 'number' && Number.isFinite(line) ? Math.trunc(line) : null,
        disposition: text(body.disposition, 20),
      },
    ];
  });
}

const WINDOW_MS = 60_000;
const PER_WINDOW = 60;
let current = { start: 0, count: 0 };

/** At most 60 log lines a minute in each process; more reports of the same rollout add nothing */
export function mayLogReport(now = Date.now()): boolean {
  if (now - current.start >= WINDOW_MS) current = { start: now, count: 0 };
  current.count += 1;
  return current.count <= PER_WINDOW;
}
