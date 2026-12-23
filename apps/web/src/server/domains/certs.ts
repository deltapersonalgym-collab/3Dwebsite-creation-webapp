import { getConfig, type AppConfig } from '../config';

/**
 * 独自ドメインの証明書の発行先。
 * - simulated: 発行したものとして扱う（開発・試験のみ。画面に「模擬」と表示し、本番の起動時は拒否）
 * - fly: Fly.io の証明書 API（Machines API）。アプリに証明書を追加し、発行状況を確認する
 * - on_demand: 前段のプロキシ（Caddy の on-demand TLS 等）が最初のアクセスで発行する。
 *   発行の可否は /api/internal/tls/ask で確認され、発行済みかは HTTPS の到達確認で判定する
 */
export type CertState = 'pending' | 'issued' | 'failed';

export interface CertResult {
  state: CertState;
  detail?: Record<string, unknown>;
}

export class CertError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'CertError';
  }
}

export interface CertProvider {
  readonly driver: AppConfig['CERT_DRIVER'];
  readonly simulated: boolean;
  /** 発行状況を HTTPS への到達で確かめる必要があるか（実際の証明書では常に確かめる） */
  readonly probe: boolean;
  request(hostname: string): Promise<CertResult>;
  check(hostname: string): Promise<CertResult>;
  remove(hostname: string): Promise<void>;
}

export const simulatedCerts: CertProvider = {
  driver: 'simulated',
  simulated: true,
  probe: false,
  request: async () => ({ state: 'issued', detail: { simulated: true } }),
  check: async () => ({ state: 'issued', detail: { simulated: true } }),
  remove: async () => {},
};

export const onDemandCerts: CertProvider = {
  driver: 'on_demand',
  simulated: false,
  probe: true,
  request: async () => ({
    state: 'pending',
    detail: { note: '最初の HTTPS アクセスで発行されます' },
  }),
  check: async () => ({ state: 'pending' }),
  remove: async () => {},
};

interface FlyOptions {
  /** The Machines API: https://api.machines.dev */
  url: string;
  token: string;
  app: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** What the Machines API says about one hostname (https://fly.io/docs/machines/api/certificates-resource/) */
interface FlyCertificate {
  configured: boolean;
  status?: string | null;
  rate_limited_until?: string | null;
  certificates?: { source: string; status: string }[];
  validation?: Record<string, boolean>;
  validation_errors?: unknown[];
}

function certState(c: FlyCertificate | null): CertResult {
  if (!c) return { state: 'pending', detail: { found: false } };
  const issued = (c.certificates ?? []).some((x) => x.status === 'active');
  return {
    state: c.configured && issued ? 'issued' : 'pending',
    // For whoever looks into a domain that does not get its certificate
    detail: {
      configured: c.configured,
      status: c.status ?? null,
      issued,
      validation: c.validation ?? null,
      errors: c.validation_errors ?? [],
      ...(c.rate_limited_until ? { rateLimitedUntil: c.rate_limited_until } : {}),
    },
  };
}

export function flyCerts(opts: FlyOptions): CertProvider {
  const doFetch = opts.fetchImpl ?? fetch;
  const base = `${opts.url.replace(/\/$/, '')}/v1/apps/${encodeURIComponent(opts.app)}/certificates`;
  /** null: the app has no such hostname */
  async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: object) {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
      });
    } catch (err) {
      throw new CertError(
        `証明書 API に接続できません: ${String(err)}`,
        'cert_api_unreachable',
        true,
      );
    }
    if (res.status === 404) return null;
    const text = await res.text();
    if (!res.ok) {
      const { error } = parse<{ error?: string }>(text) ?? {};
      throw new CertError(
        `証明書 API がエラーを返しました（${res.status}${error ? `：${error.slice(0, 300)}` : ''}）`,
        res.status === 401 || res.status === 403 ? 'cert_api_denied' : 'cert_api_error',
        res.status >= 500 || res.status === 429,
      );
    }
    return parse<T>(text) ?? ({} as T);
  }
  // encodeURIComponent leaves the star of a wildcard as it is, and the API asks for %2A
  const inPath = (hostname: string) => encodeURIComponent(hostname).replaceAll('*', '%2A');
  const check = async (hostname: string) =>
    certState(await call<FlyCertificate>('POST', `/${inPath(hostname)}/check`));
  return {
    driver: 'fly',
    simulated: false,
    probe: true,
    async request(hostname) {
      try {
        const made = await call<FlyCertificate>('POST', '/acme', { hostname });
        if (!made)
          throw new CertError(
            `証明書を発行するアプリ（${opts.app}）が見つかりません`,
            'cert_api_error',
            false,
          );
        return certState(made);
      } catch (err) {
        // The app has the hostname already, for example because another site of ours used it before
        if (err instanceof CertError && /409|already|exists|taken/i.test(err.message))
          return check(hostname);
        throw err;
      }
    },
    check,
    async remove(hostname) {
      await call('DELETE', `/${inPath(hostname)}`);
    },
  };
}

function parse<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function createCertProvider(config: AppConfig, fetchImpl?: typeof fetch): CertProvider {
  switch (config.CERT_DRIVER) {
    case 'fly':
      if (!config.FLY_API_TOKEN || !config.FLY_APP_NAME)
        throw new Error('FLY_API_TOKEN と FLY_APP_NAME が必要です');
      return flyCerts({
        url: config.FLY_API_URL,
        token: config.FLY_API_TOKEN,
        app: config.FLY_APP_NAME,
        fetchImpl,
      });
    case 'on_demand':
      return onDemandCerts;
    default:
      return simulatedCerts;
  }
}

let cached: CertProvider | undefined;
export function getCertProvider(): CertProvider {
  cached ??= createCertProvider(getConfig());
  return cached;
}
