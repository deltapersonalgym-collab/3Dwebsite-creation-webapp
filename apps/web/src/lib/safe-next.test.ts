import { describe, expect, it } from 'vitest';
import { safeNext, withNext } from './safe-next';

describe('safeNext', () => {
  it('lets pages of this app through', () => {
    for (const ok of ['/app', '/app/x/sites?q=1#a', '/ops/customers', '/invite?token=abc'])
      expect(safeNext(ok)).toBe(ok);
  });

  it('never leads to another host, however it is written', () => {
    for (const bad of [
      undefined,
      '',
      ['/app', '/app'],
      'https://evil.example/app',
      '//evil.example/app',
      '/\\evil.example',
      '\\/evil.example',
      ' /app',
      'javascript:alert(1)',
      '/apple',
      '/opsy',
      '/login',
    ])
      expect(safeNext(bad)).toBe('/app');
    // What still passes stays on the host when the browser resolves it
    for (const odd of ['/app/..//evil.example', '/app/../\\evil.example', '/app?//evil.example'])
      expect(new URL(safeNext(odd), 'https://app.example').host).toBe('app.example');
  });

  it('is kept when somebody goes from one login page to the other', () => {
    expect(withNext('/signup', '/app')).toBe('/signup');
    const link = new URL(withNext('/signup', '/invite?token=a-b'), 'https://app.example');
    expect(link.pathname).toBe('/signup');
    expect(safeNext(link.searchParams.get('next') ?? undefined)).toBe('/invite?token=a-b');
  });
});
