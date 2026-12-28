import { NextResponse, type NextRequest } from 'next/server';
import { getConfig } from '@/server/config';
import { getDb } from '@/server/db/client';
import { AppError } from '@/server/errors';
import { currentUser, requestUiLocale } from '@/server/http';
import { localizeError } from '@/server/i18n-errors';
import { log } from '@/server/log';
import { completeSearchConnect } from '@/server/services/search-console';
import { translatorFor } from '@/server/texts';

/** Google の同意画面からの戻り先。結果を成果画面に渡す（ログインしていなければログインへ） */
export async function GET(req: NextRequest) {
  const base = getConfig().APP_BASE_URL;
  const user = await currentUser();
  if (!user) {
    const next = `${req.nextUrl.pathname}${req.nextUrl.search}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, base));
  }
  const q = req.nextUrl.searchParams;
  try {
    const path = await completeSearchConnect(getDb(), user.id, {
      code: q.get('code'),
      state: q.get('state'),
      error: q.get('error'),
    });
    return NextResponse.redirect(new URL(path, base), { headers: { 'cache-control': 'no-store' } });
  } catch (err) {
    const locale = await requestUiLocale(req);
    const t = translatorFor(locale);
    const title = t('extend.insights.searchResult.title');
    const message =
      err instanceof AppError
        ? localizeError(locale, err.code, err.message, err.details)
        : t('common.unexpectedError');
    if (!(err instanceof AppError)) log.error('search.callback_failed', { error: String(err) });
    return new NextResponse(
      `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;padding:15vh 24px;text-align:center"><h1 style="font-size:1.3rem">${title}</h1><p>${message.replace(/[<>&"]/g, '')}</p><p><a href="/app">${t('errorPage.notFound.toApp')}</a></p></body></html>`,
      {
        status: err instanceof AppError ? err.status : 500,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      },
    );
  }
}
