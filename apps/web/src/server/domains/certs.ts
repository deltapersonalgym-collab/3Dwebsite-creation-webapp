import { getConfig, type AppConfig } from '../config';

/**
 * 独自ドメインの証明書の発行先。
 * - simulated: 発行したものとして扱う（開発・試験のみ。画面に「模擬」と表示し、本番の起動時は拒否）
 * - fly: Fly.io の証明書 API（GraphQL）。アプリに証明書を追加し、発行状況を確認する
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
  url: string;
  token: string;
  app: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const CERT_FIELDS = 'hostname configured clientStatus issued { nodes { type expiresAt } }';

interface FlyCert {
  hostname: string;
  configured: boolean;
  clientStatus?: string | null;
  issued?: { nodes: { type: string; expiresAt?: string }[] } | null;
}

function certState(c: FlyCert | null | undefined): CertResult {
  if (!c) return { state: 'pending', detail: { found: false } };
  const issued = (c.issued?.nodes ?? []).length > 0;
  const detail = { configured: c.configured, clientStatus: c.clientStatus ?? null, issued };
  if (c.configured && (issued || c.clientStatus === 'Ready')) return { state: 'issued', detail };
  return { state: 'pending', detail };
}

export function flyCerts(opts: FlyOptions): CertProvider {
  const doFetch = opts.fetchImpl ?? fetch;
  async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(opts.url, {
        method: 'POST',
        headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
      });
    } catch (err) {
      throw new CertError(
        `証明書 API に接続できません: ${String(err)}`,
        'cert_api_unreachable',
        true,
      );
    }
    if (!res.ok) {
      const retryable = res.status >= 500 || res.status === 429;
      throw new CertError(
        `証明書 API がエラーを返しました（${res.status}）`,
        'cert_api_error',
        retryable,
      );
    }
    const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (body.errors?.length) {
      throw new CertError(
        `証明書 API がエラーを返しました: ${body.errors.map((e) => e.message).join(' / ')}`,
        'cert_api_error',
        false,
      );
    }
    return body.data as T;
  }
  const check = async (hostname: string) => {
    const data = await gql<{ app: { certificate: FlyCert | null } | null }>(
      `query($appName: String!, $hostname: String!) { app(name: $appName) { certificate(hostname: $hostname) { ${CERT_FIELDS} } } }`,
      { appName: opts.app, hostname },
    );
    return certState(data.app?.certificate);
  };
  return {
    driver: 'fly',
    simulated: false,
    probe: true,
    async request(hostname) {
      try {
        const data = await gql<{ addCertificate: { certificate: FlyCert | null } | null }>(
          `mutation($appId: ID!, $hostname: String!) { addCertificate(appId: $appId, hostname: $hostname) { certificate { ${CERT_FIELDS} } } }`,
          { appId: opts.app, hostname },
        );
        return certState(data.addCertificate?.certificate);
      } catch (err) {
        // 既に追加済み（別のサイトから付け替えた等）なら状況の確認に進む
        if (err instanceof CertError && /already|exists|taken/i.test(err.message))
          return check(hostname);
        throw err;
      }
    },
    check,
    async remove(hostname) {
      await gql(
        `mutation($appId: ID!, $hostname: String!) { deleteCertificate(appId: $appId, hostname: $hostname) { app { name } } }`,
        { appId: opts.app, hostname },
      );
    },
  };
}

export function createCertProvider(config: AppConfig): CertProvider {
  switch (config.CERT_DRIVER) {
    case 'fly':
      if (!config.FLY_API_TOKEN || !config.FLY_APP_NAME)
        throw new Error('FLY_API_TOKEN と FLY_APP_NAME が必要です');
      return flyCerts({
        url: config.FLY_API_URL,
        token: config.FLY_API_TOKEN,
        app: config.FLY_APP_NAME,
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
