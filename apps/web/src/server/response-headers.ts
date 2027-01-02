import { ServerResponse } from 'node:http';

/**
 * 外へ出さない枠組みの内部ヘッダー。
 * Next（16.5）の経路処理は、proxy.ts の書き換え先（/site-host/<ホスト名>/<パス>?<クエリ>）を
 * 応答の x-middleware-rewrite にそのまま載せる（設定で止められない）。公開サイトの訪問者に内部の経路を見せないよう、
 * 応答のヘッダーを書き出す直前に取り除く。公開サイトの応答は静的な HTML で、Next の画面遷移（RSC）には使わない。
 */
export const INTERNAL_RESPONSE_HEADERS = ['x-middleware-rewrite'] as const;

const MARK = Symbol.for('voxigon.stripInternalResponseHeaders');

/** Node の応答（ServerResponse）がヘッダーを書き出す前に、内部ヘッダーを取り除く。何度呼んでも1回だけ入れる */
export function stripInternalResponseHeaders(): void {
  const proto = ServerResponse.prototype as ServerResponse & { [MARK]?: true };
  if (proto[MARK]) return;
  const original = proto.writeHead;
  proto.writeHead = function writeHead(this: ServerResponse, ...args: unknown[]) {
    for (const h of INTERNAL_RESPONSE_HEADERS) if (this.hasHeader(h)) this.removeHeader(h);
    return (original as (...a: unknown[]) => ServerResponse).apply(this, args);
  } as typeof original;
  Object.defineProperty(proto, MARK, { value: true });
}
