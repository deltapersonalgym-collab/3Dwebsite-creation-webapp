'use client';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** What to say when no answer of the server says it. The server words its own errors. */
const TEXT = {
  ja: {
    network: '通信できませんでした。接続を確認して再試行してください',
    unknown: (status: number) =>
      `処理できませんでした（${status}）。時間をおいて再試行してください`,
  },
  en: {
    network: 'Could not connect. Check your connection and try again.',
    unknown: (status: number) => `Something went wrong (${status}). Try again in a moment.`,
  },
  ko: {
    network: '연결하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.',
    unknown: (status: number) => `처리하지 못했습니다(${status}). 잠시 후 다시 시도하세요.`,
  },
};
const text = () => TEXT[document.documentElement.lang.slice(0, 2) as keyof typeof TEXT] ?? TEXT.ja;

/** Without a limit a request on a dead connection would never answer. */
const TIMEOUT = 30_000;

/** Calls the API from the workspace. Throws an ApiError with a message for the person on failure. */
export async function apiFetch<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown; form?: FormData; file?: Blob; timeout?: number } = {},
): Promise<T> {
  const upload = init.form ?? init.file;
  // Uploads take as long as the connection needs
  const limit = init.timeout ?? (upload ? 0 : TIMEOUT);
  let res: Response;
  let body: string;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body !== undefined || upload ? 'POST' : 'GET'),
      // The browser names the type of an upload itself
      headers:
        !upload && init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: upload ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
      credentials: 'same-origin',
      signal: limit ? AbortSignal.timeout(limit) : undefined,
    });
    body = await res.text();
  } catch {
    throw new ApiError(0, 'network', text().network, null);
  }
  let data: unknown = null;
  try {
    data = body ? JSON.parse(body) : null;
  } catch {
    // Not JSON: a proxy or a crashed server answered
  }
  if (!res.ok) {
    const e = (data as { error?: { code: string; message: string; details: unknown } } | null)
      ?.error;
    throw new ApiError(
      res.status,
      e?.code ?? 'unknown',
      e?.message ?? text().unknown(res.status),
      e?.details ?? null,
    );
  }
  return data as T;
}
