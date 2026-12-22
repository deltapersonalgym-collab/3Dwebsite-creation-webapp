import { describe, expect, it } from 'vitest';
import { mayLogReport, parseCspReports } from './csp-report';

describe('CSP reports', () => {
  it('keeps the cause and drops tokens, queries and samples', () => {
    const raw = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://app.example.jp/reset-password?token=SECRET',
        referrer: 'https://app.example.jp/invite?token=SECRET',
        'effective-directive': 'script-src-elem',
        'original-policy': "script-src 'nonce-SECRET'",
        'blocked-uri': 'https://evil.example/a.js?token=SECRET',
        'source-file': 'https://app.example.jp/_next/a.js?token=SECRET',
        'line-number': 12.7,
        'script-sample': 'SECRET',
        disposition: 'enforce',
      },
    });
    const [v] = parseCspReports(raw);
    expect(v).toEqual({
      directive: 'script-src-elem',
      blocked: 'https://evil.example',
      page: '/reset-password',
      source: 'https://app.example.jp/_next/a.js',
      line: 12,
      disposition: 'enforce',
    });
    const share = parseCspReports(
      JSON.stringify({
        'csp-report': {
          'document-uri': 'https://app.example.jp/share/SECRET/x',
          'violated-directive': 'img-src',
          'blocked-uri': 'inline',
        },
      }),
    );
    expect(share[0]).toMatchObject({ page: '/share/[token]/x', blocked: 'inline' });
    expect(JSON.stringify([v, share])).not.toContain('SECRET');
  });

  it('reads the Reporting API format', () => {
    expect(
      parseCspReports(
        JSON.stringify([
          {
            type: 'csp-violation',
            body: {
              documentURL: 'https://app.example.jp/app/acme',
              effectiveDirective: 'worker-src',
              blockedURL: 'blob:https://app.example.jp/3f1c',
            },
          },
          { type: 'deprecation', body: {} },
        ]),
      ),
    ).toEqual([
      {
        directive: 'worker-src',
        blocked: 'https://app.example.jp',
        page: '/app/acme',
        source: '',
        line: null,
        disposition: '',
      },
    ]);
  });

  it('ignores everything else and cannot put line breaks into the log', () => {
    for (const raw of ['', 'x', '1', 'null', '[]', '{}', '{"csp-report":1}', '{"csp-report":{}}'])
      expect(parseCspReports(raw), raw).toEqual([]);
    const many = JSON.stringify(
      Array(50).fill({ 'csp-report': { 'effective-directive': 'a\n\u001b[31mb' } }),
    );
    const got = parseCspReports(many);
    expect(got).toHaveLength(10);
    expect(got[0]!.directive).toBe('a[31mb');
  });

  it('logs at most 60 reports a minute', () => {
    const t = 1_000_000;
    expect(Array.from({ length: 100 }, () => mayLogReport(t)).filter(Boolean)).toHaveLength(60);
    expect(mayLogReport(t + 60_000)).toBe(true);
  });
});
