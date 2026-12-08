import { NextResponse, type NextRequest } from 'next/server';
import {
  hostRulesFromEnv,
  isAppHost,
  normalizeHost,
  SITE_HOST_PREFIX,
} from './server/publish/hosts';

const rules = hostRulesFromEnv(process.env);

/**
 * ホスト名で振り分ける。管理画面のホスト名はそのまま、それ以外（サブドメイン・独自ドメイン）は
 * 公開版の配信（/site-host/<ホスト名>/...）へ書き換える。公開サイトのホスト名からは管理画面・API に届かない。
 */
export function proxy(request: NextRequest) {
  const host = normalizeHost(request.headers.get('host'));
  const { pathname, search } = request.nextUrl;
  if (isAppHost(host, rules)) {
    // 配信用の内部パスを管理画面のホスト名で開かせない（顧客のページを管理画面と同じオリジンに出さない）
    if (pathname === SITE_HOST_PREFIX || pathname.startsWith(`${SITE_HOST_PREFIX}/`)) {
      return new NextResponse('Not Found', { status: 404 });
    }
    return NextResponse.next();
  }
  const dest = `${SITE_HOST_PREFIX}/${encodeURIComponent(host!)}${pathname === '/' ? '' : pathname}${search}`;
  // request.nextUrl は 127.0.0.1 を localhost に置き換えるため、元の request.url を基準にする。
  // 基準のオリジンがずれると Next は「外部への書き換え」と見なして自分自身へ中継してしまう
  return NextResponse.rewrite(new URL(dest, request.url));
}
