// E2E 用：手元の DNS サーバー（UDP）と、レコードを設定する HTTP の窓口を起動する。
// playwright.config.ts の webServer から起動し、アプリは DNS_SERVERS でここへ問い合わせる。
import http from 'node:http';
import { FakeDns, type RecordType } from '../test/fake-dns';

const dnsPort = Number(process.env.FAKE_DNS_PORT ?? 5391);
const controlPort = Number(process.env.FAKE_DNS_CONTROL_PORT ?? 5392);
const dns = new FakeDns();
await dns.start(dnsPort);

http
  .createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.end('ok');
      return;
    }
    if (req.method === 'POST' && req.url === '/records') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const r = JSON.parse(body) as { name: string; type: RecordType; values: string[] };
        dns.set(r.name, r.type, r.values);
        res.end('ok');
      });
      return;
    }
    res.statusCode = 404;
    res.end();
  })
  .listen(controlPort, '127.0.0.1', () => {
    console.warn(`fake dns on 127.0.0.1:${dnsPort} (control ${controlPort})`);
  });
