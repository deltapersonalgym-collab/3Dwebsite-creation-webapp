/**
 * Requests to addresses that customers enter (webhooks, their own domains). Such an address must not lead to the
 * internal network: neither as an IP address in any spelling, nor through a name that resolves to one.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

/** Ranges that are not the public internet (RFC 6890). Documentation ranges lead nowhere and are left out */
const PRIVATE_V4: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
];
const v4Number = (ip: string) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
const isPrivateV4 = (ip: string) =>
  PRIVATE_V4.some(
    ([base, bits]) =>
      Math.floor(v4Number(ip) / 2 ** (32 - bits)) === Math.floor(v4Number(base) / 2 ** (32 - bits)),
  );

/** The eight groups of an IPv6 address. The URL parser gives one spelling for all notations */
function v6Groups(ip: string): number[] {
  const [head = '', tail] = new URL(`http://[${ip}]/`).hostname.slice(1, -1).split('::');
  const before = head ? head.split(':') : [];
  const after = tail ? tail.split(':') : [];
  const gap = tail === undefined ? 0 : 8 - before.length - after.length;
  return [...before, ...Array<string>(gap).fill('0'), ...after].map((x) => parseInt(x, 16));
}

function isPrivateV6(ip: string): boolean {
  const g = v6Groups(ip);
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  const [a, b] = g as [number, number];
  // Addresses that stand for an IPv4 address: ::ffff:0:0/96 (mapped) and 64:ff9b::/96 (NAT64)
  if ((zero(0, 5) && g[5] === 0xffff) || (a === 0x64 && b === 0xff9b && zero(2, 6)))
    return isPrivateV4([g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255].join('.'));
  // Only 2000::/3 is public. Inside it: protocol assignments with Teredo (2001::/23) and 6to4 (2002::/16)
  return (a & 0xe000) !== 0x2000 || (a === 0x2001 && b < 0x200) || a === 0x2002;
}

export function isPrivateAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateV4(ip);
  // An address with a zone (fe80::1%eth0) is local by definition; anything unreadable is not trusted
  return family === 6 && !ip.includes('%') ? isPrivateV6(ip) : true;
}

/**
 * What one visitor can be told apart by when counting requests: the IPv4 address, or the first half of an IPv6 address
 * (whoever has one address of a /64 network can use all of them).
 */
export function visitorNetwork(ip: string): string {
  if (net.isIP(ip) !== 6 || ip.includes('%')) return ip;
  const g = v6Groups(ip);
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff)
    return [g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255].join('.');
  return `${g
    .slice(0, 4)
    .map((x) => x.toString(16))
    .join(':')}::/64`;
}

/** Whether a host name from a URL is an internal target by itself. Names are checked again when they are resolved */
export function isInternalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (net.isIP(host)) return isPrivateAddress(host);
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal');
}

/**
 * Name resolution that refuses internal addresses. It runs as part of connecting, so the address that was checked is
 * the address that is used (a name cannot point somewhere else a moment later).
 */
export const publicLookup: net.LookupFunction = (hostname, options, cb) => {
  dns.lookup(hostname, options, (err, address, family) => {
    if (err) return cb(err, address, family);
    const list = Array.isArray(address) ? address : [{ address, family }];
    if (list.some((a) => isPrivateAddress(a.address))) {
      const refused = Object.assign(new Error('宛先が内部ネットワークのアドレスです'), {
        code: 'EPRIVATE',
      });
      return cb(refused, address, family);
    }
    cb(null, address, family);
  });
};

export interface PublicRequest {
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  /** Development and tests: allow targets on this machine */
  allowLocal: boolean;
  /** For the whole exchange, not only for a pause between two packets */
  timeoutMs: number;
  /** The rest of a longer answer is not read */
  maxBytes: number;
}

/** Sends one request. Redirects are not followed: the answer would come from an address nobody has checked */
export function requestPublic(
  url: URL,
  o: PublicRequest,
): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    if (!o.allowLocal && isInternalHost(url.hostname)) {
      reject(
        Object.assign(new Error('宛先が内部ネットワークのアドレスです'), { code: 'EPRIVATE' }),
      );
      return;
    }
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(
      url,
      {
        method: o.method,
        headers: {
          ...(o.body === undefined ? {} : { 'content-length': String(Buffer.byteLength(o.body)) }),
          ...o.headers,
        },
        ...(o.allowLocal ? {} : { lookup: publicLookup }),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).subarray(0, o.maxBytes),
          });
        res.on('data', (c: Buffer) => {
          chunks.push(c);
          size += c.length;
          if (size >= o.maxBytes) {
            finish();
            res.destroy();
          }
        });
        res.on('end', finish);
        res.on('error', reject);
      },
    );
    const deadline = setTimeout(
      () => req.destroy(Object.assign(new Error('timeout'), { code: 'EDEADLINE' })),
      o.timeoutMs,
    );
    req.on('close', () => clearTimeout(deadline));
    req.on('error', reject);
    req.end(o.body);
  });
}
