import { siteFonts } from '@/server/fonts';
import { FONTS_VERSION } from '@/site-renderer/fonts';

/**
 * The typefaces of the sites for the studio, previews and thumbnails: stylesheets and the pieces they
 * name (server/fonts/library.ts). Published sites have files of their own.
 *
 * A page that was opened before an update may still ask with the version before it. It gets today's file,
 * which only this version may keep.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ version: string; file: string }> },
) {
  const { version, file: name } = await params;
  const file = await (await siteFonts()).file(name);
  if (!file) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(file.body), {
    headers: {
      'content-type': file.type,
      'cache-control':
        version === FONTS_VERSION ? 'public, max-age=31536000, immutable' : 'no-store',
    },
  });
}
