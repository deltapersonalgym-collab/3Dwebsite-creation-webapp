import { isUiLocale } from '@/i18n/locales';
import { messagesFor } from '@/i18n/messages';

/** The texts of the interface in one language. They are part of the program and the same for everybody. */
export async function GET(_req: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUiLocale(locale)) return new Response('Not Found', { status: 404 });
  return Response.json(messagesFor(locale), {
    headers: { 'cache-control': 'public, max-age=31536000, immutable' },
  });
}
