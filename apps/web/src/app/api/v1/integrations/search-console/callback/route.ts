import { NextResponse, type NextRequest } from 'next/server';
import { getConfig } from '@/server/config';
import { getDb } from '@/server/db/client';
import { AppError } from '@/server/errors';
import { currentUser } from '@/server/http';
import { log } from '@/server/log';
import { completeSearchConnect } from '@/server/services/search-console';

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
    const message =
      err instanceof AppError
        ? err.message
        : '検索データに接続できませんでした。もう一度お試しください';
    if (!(err instanceof AppError)) log.error('search.callback_failed', { error: String(err) });
    return new NextResponse(
      `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>接続できませんでした</title></head><body style="font-family:system-ui,sans-serif;padding:15vh 24px;text-align:center"><h1 style="font-size:1.3rem">接続できませんでした</h1><p>${message.replace(/[<>&"]/g, '')}</p><p><a href="/app">管理画面へ戻る</a></p></body></html>`,
      {
        status: err instanceof AppError ? err.status : 500,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      },
    );
  }
}
