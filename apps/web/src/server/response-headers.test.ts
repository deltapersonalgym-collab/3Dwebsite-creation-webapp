import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stripInternalResponseHeaders } from './response-headers';

let server: Server;
let base: string;

beforeAll(async () => {
  stripInternalResponseHeaders();
  stripInternalResponseHeaders(); // 2回呼んでも二重に入らない
  server = createServer((req, res) => {
    // Next の経路処理と同じく、書き換え先を setHeader で載せてから本文を返す
    res.setHeader('x-middleware-rewrite', '/site-host/shop.example.com/secret?x=1');
    res.setHeader('x-voxigon-publication', '3');
    if (req.url === '/implicit') {
      res.end('implicit'); // writeHead を呼ばない（Node が内部で呼ぶ）
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('内部ヘッダーを外へ出さない（P0-07）', () => {
  it.each(['/explicit', '/implicit'])(
    '%s：x-middleware-rewrite を取り除き、他のヘッダーは残す',
    async (path) => {
      for (const method of ['GET', 'HEAD']) {
        const res = await fetch(`${base}${path}`, { method });
        expect(res.headers.get('x-middleware-rewrite')).toBeNull();
        expect(res.headers.get('x-voxigon-publication')).toBe('3');
        expect(res.status).toBe(200);
      }
    },
  );
});
