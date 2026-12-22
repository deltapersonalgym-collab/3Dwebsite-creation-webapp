import { promisify } from 'node:util';
import { brotliDecompress } from 'node:zlib';
import { siteFonts } from '@/server/fonts';
import { FONTS_VERSION } from '@/site-renderer/fonts';

const unpack = promisify(brotliDecompress);

/**
 * The typefaces of the sites for the studio, previews and thumbnails: stylesheets and the pieces they
 * name (server/fonts/library.ts). Published sites have files of their own.
 *
 * A page that was opened before an update may still ask with the version before it. It gets today's file,
 * which only this version may keep.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ version: string; file: string }> },
) {
  const { version, file: name } = await params;
  const file = await (await siteFonts()).file(name);
  if (!file) return new Response(null, { status: 404 });
  const brotli = /\bbr\b/.test(request.headers.get('accept-encoding') ?? '');
  return new Response(new Uint8Array(brotli ? file.brotli : await unpack(file.brotli)), {
    headers: {
      'content-type': file.type,
      ...(brotli ? { 'content-encoding': 'br' } : {}),
      vary: 'accept-encoding',
      'cache-control':
        version === FONTS_VERSION ? 'public, max-age=31536000, immutable' : 'no-store',
    },
  });
}
