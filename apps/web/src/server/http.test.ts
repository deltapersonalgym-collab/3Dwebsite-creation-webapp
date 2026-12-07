import { describe, expect, it } from 'vitest';
import { clientIpFrom } from './http';

describe('clientIpFrom', () => {
  it('x-forwarded-for は直前のプロキシが付けた右端の値を使う（左端は利用者が偽装できる）', () => {
    const h = new Headers({ 'x-forwarded-for': '1.1.1.1, 203.0.113.9' });
    expect(clientIpFrom(h, 'x-forwarded-for')).toBe('203.0.113.9');
  });
  it('事業者の専用ヘッダーを指定できる', () => {
    const h = new Headers({ 'fly-client-ip': '198.51.100.7', 'x-forwarded-for': '1.1.1.1' });
    expect(clientIpFrom(h, 'fly-client-ip')).toBe('198.51.100.7');
  });
  it('ヘッダーがなければ unknown', () => {
    expect(clientIpFrom(new Headers(), 'x-forwarded-for')).toBe('unknown');
  });
});
