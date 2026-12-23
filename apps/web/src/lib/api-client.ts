'use client';

import { PAGE_LOCALE_HEADER } from './public-pages';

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
const language = () => document.documentElement.lang.slice(0, 2);
const text = () => TEXT[language() as keyof typeof TEXT] ?? TEXT.ja;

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
      headers: {
        [PAGE_LOCALE_HEADER]: language(),
        // The browser names the type of an upload itself
        ...(!upload && init.body !== undefined && { 'content-type': 'application/json' }),
      },
      body: upload ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
      credentials: 'same-origin',
      signal: limit ? AbortSignal.timeout(limit) : undefined,
    });
    body = await res.text();
  } catch {
    throw new ApiError(0, 'network', text().network, null);
  }
  return read<T>(res.status, body);
}

/** Sends a file. `onProgress` tells how much of it has arrived, from 0 to 1; `signal` stops it. */
export function apiUpload<T = unknown>(
  path: string,
  form: FormData,
  { onProgress, signal }: { onProgress?: (share: number) => void; signal?: AbortSignal } = {},
): Promise<T> {
  return new Promise((resolve, reject) => {
    // fetch() does not tell how far an upload has come
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.setRequestHeader(PAGE_LOCALE_HEADER, language());
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      try {
        resolve(read<T>(xhr.status, xhr.responseText));
      } catch (e) {
        reject(e);
      }
    };
    xhr.onerror = () => reject(new ApiError(0, 'network', text().network, null));
    xhr.onabort = () => reject(signal?.reason);
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.send(form);
  });
}

/** The data of an answer, or an ApiError with what the server says about it. */
function read<T>(status: number, body: string): T {
  let data: unknown = null;
  try {
    data = body ? JSON.parse(body) : null;
  } catch {
    // Not JSON: a proxy or a crashed server answered
  }
  if (status < 200 || status > 299) {
    const e = (data as { error?: { code: string; message: string; details: unknown } } | null)
      ?.error;
    throw new ApiError(
      status,
      e?.code ?? 'unknown',
      e?.message ?? text().unknown(status),
      e?.details ?? null,
    );
  }
  return data as T;
}
