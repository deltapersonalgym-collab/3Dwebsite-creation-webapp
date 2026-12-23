// The outside services of a staging deployment, in one process: Fly.io's front and its API for certificates, the DNS,
// Tigris, the mail server and Stripe. go.sh starts it.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
import { FakeDns } from '../../test/fake-dns';
import { FakeS3 } from '../../test/fake-s3';
import { FakeStripe } from '../../test/fake-stripe';
import { MailServer } from '../../test/mail-server';

const work = process.env.REHEARSAL_DIR!;
const ADMIN = 'staging.voxigon.test';
const SITES = 'staging.voxigon-sites.test';
const APP = 'voxigon-staging';
const TOKEN = 'FlyV1 fm2_rehearsal';
const V4 = '203.0.113.10';
const V6 = '2001:db8::10';
const WEB_PORT = 3000;

// ---------------------------------------------------------------- certificates
const openssl = (...args: string[]) =>
  execFileSync('openssl', args, { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] });
const contexts = new Map<string, tls.SecureContext>();
let serial = 100;
function issue(host: string) {
  const file = host.replace('*', '_');
  openssl(
    'req',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    `${file}.key`,
    '-out',
    `${file}.csr`,
    '-subj',
    `/CN=${host}`,
  );
  writeFileSync(path.join(work, `${file}.ext`), `subjectAltName=DNS:${host}\n`);
  openssl(
    'x509',
    '-req',
    '-in',
    `${file}.csr`,
    '-CA',
    'ca.pem',
    '-CAkey',
    'ca.key',
    '-set_serial',
    String(serial++),
    '-days',
    '2',
    '-extfile',
    `${file}.ext`,
    '-out',
    `${file}.pem`,
  );
  contexts.set(
    host,
    tls.createSecureContext({
      key: readFileSync(path.join(work, `${file}.key`)),
      cert: readFileSync(path.join(work, `${file}.pem`)),
    }),
  );
}
const contextOf = (name: string) => contexts.get(name) ?? contexts.get(name.replace(/^[^.]+/, '*'));

// ---------------------------------------------------------------- Fly's front
const front = https.createServer(
  {
    SNICallback: (name, done) => {
      const found = contextOf(name);
      done(found ? null : new Error(`no certificate for ${name}`), found);
    },
  },
  (req, res) => {
    const headers: http.IncomingHttpHeaders = {
      ...req.headers,
      'fly-client-ip': String(req.headers['x-rehearsal-ip'] ?? '198.51.100.7'),
      'x-forwarded-proto': 'https',
      'x-forwarded-for': '198.51.100.7, 203.0.113.10',
    };
    delete headers['x-rehearsal-ip'];
    const inner = http.request(
      { host: '127.0.0.1', port: WEB_PORT, method: req.method, path: req.url, headers },
      (answer) => {
        res.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(res);
      },
    );
    inner.on('error', () => res.writeHead(502).end('the app does not answer'));
    req.pipe(inner);
  },
);
front.on('tlsClientError', () => {});
await new Promise<void>((r) => front.listen(443, '203.0.113.10', r));
const plain = http.createServer((req, res) =>
  res.writeHead(301, { location: `https://${req.headers.host}${req.url}` }).end(),
);
await new Promise<void>((r) => plain.listen(80, '203.0.113.10', r));

// ---------------------------------------------------------------- Fly's API for certificates
const certs = new Map<string, number>();
const flyCalls: string[] = [];
const fly = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const say = (status: number, value: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    flyCalls.push(`${req.method} ${req.url}`);
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return say(401, { error: 'unauthorized' });
    const base = `/v1/apps/${APP}/certificates`;
    if (!req.url!.startsWith(base)) return say(404, { error: 'app not found' });
    const rest = req.url!.slice(base.length);
    if (req.method === 'POST' && rest === '/acme') {
      const { hostname } = JSON.parse(body) as { hostname: string };
      if (certs.has(hostname)) return say(409, { error: 'hostname already exists' });
      certs.set(hostname, 0);
      return say(201, {
        hostname,
        configured: false,
        status: 'awaiting configuration',
        certificates: [],
      });
    }
    const [, name, check] = rest.split('/');
    const hostname = decodeURIComponent(name ?? '');
    if (!certs.has(hostname)) return say(404, { error: 'not found' });
    if (req.method === 'DELETE') {
      certs.delete(hostname);
      contexts.delete(hostname);
      return res.writeHead(204).end();
    }
    if (check !== 'check') return say(405, { error: 'not here' });
    const asked = certs.get(hostname)! + 1;
    certs.set(hostname, asked);
    // Let's Encrypt takes a moment: the second question finds it
    const active = asked > 1;
    if (active && !contexts.has(hostname)) issue(hostname);
    say(200, {
      hostname,
      configured: true,
      status: active ? 'active' : 'pending',
      certificates: [{ source: 'fly', status: active ? 'active' : 'pending' }],
    });
  });
});
await new Promise<void>((r) => fly.listen(0, '127.0.0.1', r));
// Chapter 5: `fly certs add` for the two addresses
for (const host of [ADMIN, `*.${SITES}`]) {
  certs.set(host, 5);
  issue(host);
}

// ---------------------------------------------------------------- DNS
const dns = new FakeDns();
const known = (dns as unknown as { records: Map<string, unknown> }).records;
const get = known.get.bind(known);
known.get = (name: string) =>
  get(name) ?? (name.endsWith(`.${SITES}`) ? get(`*.${SITES}`) : undefined);
for (const host of [ADMIN, `*.${SITES}`]) {
  dns.set(host, 'A', [V4]);
  dns.set(host, 'AAAA', [V6]);
}
dns.set('_dmarc.voxigon.test', 'TXT', ['v=DMARC1; p=none; rua=mailto:dmarc@voxigon.test']);
const dnsServer = await dns.start();

// ---------------------------------------------------------------- Tigris, mail, Stripe
const s3 = new FakeS3(`${APP}-files`);
s3.keepsVersions = true;
await s3.start();
const mail = new MailServer();
const smtp = await mail.listen();
const stripe = new FakeStripe(null, { empty: true });
await stripe.start();
// Chapter 9, step 5: the tax rate is made by hand in the dashboard
stripe.taxRates.set('txr_rehearsal', {
  id: 'txr_rehearsal',
  active: true,
  inclusive: true,
  percentage: 10,
});

// ---------------------------------------------------------------- what the rehearsal asks and changes
const control = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const say = (value: unknown) =>
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (req.url === '/dns') {
      const r = JSON.parse(body) as { name: string; type: 'TXT'; values: string[] };
      dns.set(r.name, r.type, r.values);
      return say({ ok: true });
    }
    if (req.url === '/state')
      return say({
        mails: mail.messages,
        files: s3.files,
        certs: [...certs.keys()],
        fly: flyCalls,
        stripe: {
          products: stripe.products.size,
          prices: stripe.prices.size,
          endpoints: [...stripe.webhookEndpoints.values()],
          events: stripe.events.map((e: { type: string; deliveries: { status: number }[] }) => [
            e.type,
            e.deliveries.map((d) => d.status),
          ]),
          keys: [...new Set(stripe.apiCalls.map((c: { key: string }) => c.key))],
        },
      });
    res.writeHead(404).end();
  });
});
await new Promise<void>((r) => control.listen(0, '127.0.0.1', r));

const portOf = (s: http.Server) => (s.address() as { port: number }).port;
writeFileSync(
  path.join(work, 'services.json'),
  JSON.stringify(
    {
      ADMIN,
      SITES,
      APP,
      TOKEN,
      V4,
      V6,
      dns: dnsServer,
      s3: s3.url,
      bucket: `${APP}-files`,
      smtp,
      stripe: stripe.url,
      fly: `http://127.0.0.1:${portOf(fly)}`,
      control: `http://127.0.0.1:${portOf(control)}`,
    },
    null,
    1,
  ),
);
console.log('services ready');
