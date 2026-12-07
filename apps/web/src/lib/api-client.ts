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

/** 管理画面から API を呼ぶ。失敗時は日本語のメッセージを持つ ApiError を投げる。 */
export async function apiFetch<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown; form?: FormData } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body !== undefined || init.form ? 'POST' : 'GET'),
      headers: init.form
        ? undefined
        : init.body !== undefined
          ? { 'content-type': 'application/json' }
          : undefined,
      body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(
      0,
      'network',
      '通信できませんでした。接続を確認して再試行してください',
      null,
    );
  }
  const data = (await res.json().catch(() => null)) as {
    error?: { code: string; message: string; details: unknown };
  } | null;
  if (!res.ok) {
    const e = data?.error;
    throw new ApiError(
      res.status,
      e?.code ?? 'unknown',
      e?.message ?? `エラーが発生しました（${res.status}）`,
      e?.details ?? null,
    );
  }
  return data as T;
}
