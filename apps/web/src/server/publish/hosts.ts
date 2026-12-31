/**
 * ホスト名の判定（proxy と配信で共通）。依存を持たない純粋な関数だけを置く。
 * 管理画面のホスト名・IPアドレス以外へのリクエストは、すべて公開サイトとして扱う。
 */

/** Host ヘッダーを比較用に整える（小文字・ポートと末尾のドットを除く）。不正なら null */
export function normalizeHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let h = raw.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    if (end < 0) return null;
    return h.slice(0, end + 1);
  }
  const colon = h.lastIndexOf(':');
  if (colon >= 0) h = h.slice(0, colon);
  if (h.endsWith('.')) h = h.slice(0, -1);
  if (!h || h.length > 253 || !/^[a-z0-9.-]+$/.test(h)) return null;
  return h;
}

/**
 * The host in an address as people report it: with or without `https://`, a path, a port or capitals, in Japanese
 * letters, or made harmless for a mail (`hxxps://shop[.]example`). null: there is none in it, as in a mail address.
 */
export function hostOfAddress(address: string): string | null {
  const page = address.trim().replaceAll('[.]', '.');
  if (/^[^\s/:@]+@[^\s/@]+$/.test(page)) return null;
  const plain = page.replace(/^[a-z]+:\/\//i, '');
  try {
    return normalizeHost(new URL(`https://${plain}`).hostname);
  } catch {
    return null;
  }
}

export function isIpLiteral(host: string): boolean {
  return host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

export interface HostRules {
  appHosts: ReadonlySet<string>;
  /** Those of them that are not the one of APP_BASE_URL (www…). Pages are not shown under them but lead there */
  extraHosts: ReadonlySet<string>;
  sitesBaseDomain: string;
  /** 開発・試験では localhost を管理画面として扱う */
  allowLocalhost: boolean;
}

export function hostRulesFromEnv(env: Record<string, string | undefined>): HostRules {
  const appHosts = new Set<string>();
  const extraHosts = new Set<string>();
  try {
    appHosts.add(new URL(env.APP_BASE_URL ?? 'http://localhost:3000').hostname.toLowerCase());
  } catch {
    // 設定の検査は config.ts が行う
  }
  for (const h of (env.APP_EXTRA_HOSTS ?? '').split(',')) {
    const n = normalizeHost(h);
    if (n && !appHosts.has(n)) extraHosts.add(n);
  }
  for (const h of extraHosts) appHosts.add(h);
  const appEnv = env.APP_ENV ?? 'development';
  return {
    appHosts,
    extraHosts,
    sitesBaseDomain: (env.SITES_BASE_DOMAIN ?? 'sites.localhost').toLowerCase(),
    allowLocalhost: appEnv === 'development' || appEnv === 'test',
  };
}

/** 管理画面（アプリ）へのリクエストか。IPアドレス直指定（稼働確認など）は管理画面として扱う */
export function isAppHost(host: string | null, rules: HostRules): boolean {
  if (!host) return true;
  if (isIpLiteral(host)) return true;
  if (rules.appHosts.has(host)) return true;
  if (rules.allowLocalhost && host === 'localhost') return true;
  return false;
}

/** <label>.<SITES_BASE_DOMAIN> ならサブドメインのラベルを返す */
export function subdomainOf(host: string, sitesBaseDomain: string): string | null {
  const suffix = `.${sitesBaseDomain}`;
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) ? label : null;
}

/** 公開サイトへ書き換える内部のパス（管理画面のホスト名からは直接開けない） */
export const SITE_HOST_PREFIX = '/site-host';

/**
 * Web サーバーの待ち受けアドレス（HOSTNAME）の検査。Next は書き換え先の 127.x・::1 を localhost に
 * 読み替えるため、ループバックの IP で待ち受けると公開サイトへの書き換えが「外部への中継」になり、
 * 公開サイトを配信できない。0.0.0.0（全インターフェース）か localhost を使う。
 */
export function listenHostProblem(hostname: string | undefined): string | null {
  if (!hostname) return null;
  const h = hostname.trim().toLowerCase();
  if (/^127(\.\d{1,3}){3}$/.test(h) || h === '::1' || h === '[::1]') {
    return `HOSTNAME=${hostname} では公開サイトを配信できません。0.0.0.0 か localhost を指定してください`;
  }
  return null;
}
