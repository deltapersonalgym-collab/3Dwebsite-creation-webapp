import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { webhookUrlProblem } from '../forms/webhook';
import {
  isInternalHost,
  isPrivateAddress,
  publicLookup,
  requestPublic,
  visitorNetwork,
} from './public-request';

let server: http.Server;
let base: string;
const seen: string[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push(req.url!);
    if (req.url === '/redirect') return res.writeHead(302, { location: '/internal' }).end();
    if (req.url === '/endless') {
      const more = () => {
        while (res.write(Buffer.alloc(16 * 1024, 97)));
      };
      res.on('drain', more);
      return more();
    }
    if (req.url === '/drip') {
      const t = setInterval(() => res.write('.'), 50);
      return res.on('close', () => clearInterval(t));
    }
    res.end('ok');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const get = (path: string, over: Partial<Parameters<typeof requestPublic>[1]> = {}) =>
  requestPublic(new URL(base + path), {
    method: 'GET',
    allowLocal: true,
    timeoutMs: 5_000,
    maxBytes: 1_000,
    ...over,
  });

describe('internal addresses', () => {
  it.each([
    // IPv4 inside IPv6, as the URL parser writes it
    '::ffff:7f00:1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '0:0:0:0:0:ffff:0a00:0001',
    '64:ff9b::7f00:1',
    '64:ff9b::a9fe:a9fe',
    '64:ff9b:1::1',
    '::7f00:1',
    '2002:7f00:1::',
    '2001::1',
    'fec0::1',
    'febf::1',
    'ff02::1',
    'fe80::1%eth0',
    '192.0.0.8',
    '198.18.0.1',
    '198.19.255.255',
    '100.127.255.255',
    '255.255.255.255',
    'not an address',
  ])('%s is private', (ip) => expect(isPrivateAddress(ip)).toBe(true));

  it.each([
    '1.1.1.1',
    '100.128.0.1',
    '172.15.0.1',
    '192.0.1.1',
    '198.20.0.1',
    '223.255.255.255',
    '::ffff:808:808',
    // DNS64 gives such addresses for public IPv4 hosts
    '64:ff9b::808:808',
    '2606:4700:4700::1111',
    '2a00:1450:4001:81b::200e',
    '2001:4860:4860::8888',
  ])('%s is public', (ip) => expect(isPrivateAddress(ip)).toBe(false));

  it.each([
    'https://[::ffff:127.0.0.1]/',
    'https://[::ffff:169.254.169.254]/latest/meta-data',
    'https://[64:ff9b::a9fe:a9fe]/',
    'https://0x7f.1/',
    'https://2130706433/',
    'https://localhost./',
    'https://db.internal./',
    'https://LOCALHOST/',
  ])('a webhook to %s is refused when it is saved', (url) =>
    expect(webhookUrlProblem(url, false)).toMatch(/内部/),
  );

  it('ordinary hosts are accepted', () => {
    for (const h of ['crm.example.com', 'internal.example.com', '[2606:4700::1111]', '8.8.8.8'])
      expect(isInternalHost(h), h).toBe(false);
  });
});

describe('requestPublic', () => {
  it('does not connect to an internal address, given directly or by name', async () => {
    seen.length = 0;
    await expect(get('/x', { allowLocal: false })).rejects.toMatchObject({ code: 'EPRIVATE' });
    for (const all of [true, false])
      await expect(
        new Promise((resolve, reject) =>
          publicLookup('localhost', { all }, (err, a) => (err ? reject(err) : resolve(a))),
        ),
      ).rejects.toMatchObject({ code: 'EPRIVATE' });
    expect(seen).toEqual([]);
  });

  it('does not follow redirects', async () => {
    seen.length = 0;
    expect((await get('/redirect')).status).toBe(302);
    expect(seen).toEqual(['/redirect']);
  });

  it('stops reading an endless answer', async () => {
    const res = await get('/endless');
    expect(res).toMatchObject({ status: 200 });
    expect(res.body).toHaveLength(1_000);
  });

  it('ends after the time limit even if the answer keeps dripping', async () => {
    const t = performance.now();
    await expect(get('/drip', { timeoutMs: 400 })).rejects.toMatchObject({ code: 'EDEADLINE' });
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});

describe('visitorNetwork', () => {
  it('counts everybody in one IPv6 /64 together, and IPv4 addresses one by one', () => {
    for (const [ip, network] of [
      ['203.0.113.9', '203.0.113.9'],
      ['2001:db8:1:2::1', '2001:db8:1:2::/64'],
      ['2001:0DB8:0001:0002:ffff:1:2:3', '2001:db8:1:2::/64'],
      ['2001:db8:1:3::1', '2001:db8:1:3::/64'],
      ['::ffff:203.0.113.9', '203.0.113.9'],
      ['fe80::1%eth0', 'fe80::1%eth0'],
      ['unknown', 'unknown'],
    ])
      expect(visitorNetwork(ip!)).toBe(network);
  });
});
