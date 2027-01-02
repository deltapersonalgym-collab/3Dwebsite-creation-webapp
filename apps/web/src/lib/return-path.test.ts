import { describe, expect, it } from 'vitest';
import { orgReturnPath } from './return-path';

describe('the page to return to after a payment', () => {
  it('keeps a page of the organization, with its query and anchor', () => {
    for (const path of [
      '/app/acme',
      '/app/acme/members',
      '/app/acme/sites/1/publish?tab=domains#domains',
    ])
      expect(orgReturnPath(path, 'acme')).toBe(path);
  });

  it('refuses other sites, other organizations and what is not an address', () => {
    for (const path of [
      undefined,
      null,
      7,
      '',
      'https://evil.example/app/acme',
      '//evil.example/app/acme',
      '/\\evil.example/app/acme',
      'javascript:alert(1)',
      '/app/acme-other/members',
      '/app/other',
      '/app/acme/../other/billing',
      '/login',
      `/app/acme/${'a'.repeat(500)}`,
    ])
      expect(orgReturnPath(path, 'acme'), String(path)).toBeNull();
  });
});
