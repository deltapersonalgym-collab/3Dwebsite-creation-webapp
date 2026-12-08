import type { NextRequest } from 'next/server';
import { serveSite } from '@/server/publish/serve';

/**
 * 公開サイトの配信。proxy.ts が公開サイトのホスト名へのリクエストをここへ書き換える
 * （管理画面のホスト名から /site-host/... を直接開くことはできない）。
 */
export const dynamic = 'force-dynamic';

async function handle(
  req: NextRequest,
  { params }: { params: Promise<{ host: string; path?: string[] }> },
) {
  const { host, path } = await params;
  const pathname = `/${(path ?? []).map(encodeURIComponent).join('/')}`;
  return serveSite(req, req.headers.get('host') ?? decodeURIComponent(host), pathname);
}

export const GET = handle;
export const HEAD = handle;
/** フォームの送信（/_m/f/...）だけ受け付ける。ほかのパスは 405 */
export const POST = handle;
