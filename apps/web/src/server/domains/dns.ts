import { Resolver } from 'node:dns/promises';
import { getConfig } from '../config';

/**
 * 独自ドメインの確認に使う DNS 参照。DNS_SERVERS を設定すればその DNS サーバーへ直接問い合わせる
 * （試験では手元の DNS サーバー、本番では公開の再帰サーバーを指定して、キャッシュの影響を減らせる）。
 */
export interface DnsLookup {
  txt(name: string): Promise<string[]>;
  cname(name: string): Promise<string[]>;
  a(name: string): Promise<string[]>;
  aaaa(name: string): Promise<string[]>;
}

const NOT_FOUND = new Set(['ENOTFOUND', 'ENODATA', 'ENONAME', 'NXDOMAIN', 'ESERVFAIL', 'EREFUSED']);

export class DnsError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'DnsError';
  }
}

async function orEmpty<T>(p: Promise<T[]>): Promise<T[]> {
  try {
    return await p;
  } catch (err) {
    const code = (err as { code?: string }).code ?? '';
    if (NOT_FOUND.has(code)) return [];
    throw new DnsError(`DNS の問い合わせに失敗しました（${code || String(err)}）`, code);
  }
}

export function createDnsLookup(servers?: string): DnsLookup {
  const r = new Resolver({ timeout: 3000, tries: 2 });
  const list = (servers ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length > 0) r.setServers(list);
  return {
    txt: async (name) => (await orEmpty(r.resolveTxt(name))).map((chunks) => chunks.join('')),
    cname: async (name) => (await orEmpty(r.resolveCname(name))).map((h) => h.toLowerCase()),
    a: (name) => orEmpty(r.resolve4(name)),
    aaaa: (name) => orEmpty(r.resolve6(name)),
  };
}

let cached: DnsLookup | undefined;
export function getDnsLookup(): DnsLookup {
  cached ??= createDnsLookup(getConfig().DNS_SERVERS);
  return cached;
}
export function resetDnsLookupForTests() {
  cached = undefined;
}
