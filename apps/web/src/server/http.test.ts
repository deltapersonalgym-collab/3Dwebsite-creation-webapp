import { describe, expect, it } from 'vitest';
import type { NextRequest } from 'next/server';
import { clientIpFrom, readJson } from './http';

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

describe('readJson（P0-08）', () => {
  const req = (body: string) =>
    new Request('http://x/api', { method: 'POST', body }) as unknown as NextRequest;
  it.each([
    '{"__proto__":{"isAdmin":true}}',
    '{"ops":[{"op":"update_theme","changes":{"constructor":{"prototype":{"x":1}}}}]}',
    '{"a":{"b":{"prototype":1}}}',
    `${'{"a":'.repeat(70)}1${'}'.repeat(70)}`,
  ])('プロトタイプの名前・深すぎる入力は 400：%s', async (body) => {
    await expect(readJson(req(body))).rejects.toMatchObject({ status: 400 });
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
  });
  it('通常の JSON はそのまま返す', async () => {
    await expect(readJson(req('{"name":"constructor の説明","items":[1,2]}'))).resolves.toEqual({
      name: 'constructor の説明',
      items: [1, 2],
    });
  });
});
