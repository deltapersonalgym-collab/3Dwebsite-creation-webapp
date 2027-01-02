/** Webhook の署名のヘッダー（t=UNIX秒,v1=HMAC-SHA256 の16進） */
export const SIGNATURE_HEADER = 'x-voxigon-signature';
/** イベントの種類のヘッダー */
export const EVENT_HEADER = 'x-voxigon-event';
/** 配送の ID のヘッダー（送り直しでも同じ。Idempotency-Key はイベントの ID） */
export const DELIVERY_HEADER = 'x-voxigon-delivery';
/** ブロックの枠の URL に付く、署名した文脈のパラメーター */
export const BLOCK_CONTEXT_PARAM = 'vx';
