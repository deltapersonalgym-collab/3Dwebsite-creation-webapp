import type { NextRequest } from 'next/server';
import { notFound } from './errors';
import { UPLOADED_FILE_CSP } from './security-headers';
import { getStorage } from './storage';

/** A file that a route may show to whoever asks. It is read only when the browser needs it */
export interface StoredFile {
  contentType: string;
  /** Another one for another content */
  etag: string;
  read: () => Promise<Buffer>;
}

/** @param what names the file in the answer when it is missing */
export function storedFile(
  row: { storageKey: string; sha256: string },
  contentType: string,
  what: string,
): StoredFile {
  return {
    contentType,
    etag: `"${row.sha256}"`,
    read: async () => {
      const file = await getStorage().get(row.storageKey);
      if (!file) throw notFound(what);
      return file.body;
    },
  };
}

/** The route has to be of the class `file` (security-headers.ts), otherwise other headers win over these */
export async function sendFile(
  req: NextRequest,
  file: StoredFile,
  cacheControl: string,
  more: Record<string, string> = {},
): Promise<Response> {
  const headers = {
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
    'content-security-policy': UPLOADED_FILE_CSP,
    etag: file.etag,
    ...more,
  };
  if (req.headers.get('if-none-match') === file.etag)
    return new Response(null, { status: 304, headers });
  const body = await file.read();
  return new Response(new Uint8Array(body), {
    headers: {
      ...headers,
      'content-type': file.contentType,
      'content-length': String(body.length),
    },
  });
}
