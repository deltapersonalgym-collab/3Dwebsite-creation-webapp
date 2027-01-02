import { NextResponse, type NextRequest } from 'next/server';
import { billingManaged } from '@/server/billing/connection';
import { verifyStripeSignature } from '@/server/billing/stripe';
import { readTextLimited } from '@/server/body-limit';
import { getConfig } from '@/server/config';
import { getDb } from '@/server/db/client';
import { AppError } from '@/server/errors';
import { log } from '@/server/log';
import { receiveStripeEvent, type IncomingEvent } from '@/server/services/billing';

/** Events of the payment service are a few kilobytes */
const MAX_BYTES = 1_000_000;

/**
 * 決済サービスからの通知（Webhook）。署名を検証して記録し、処理はジョブで行う（すぐに 200 を返す）。
 * 同じ通知の再送は1回の処理にまとめる。本文の状態は使わず、処理時に最新の状態を取り直す。
 */
export async function POST(req: NextRequest) {
  const config = getConfig();
  if (!billingManaged(config) || !config.STRIPE_WEBHOOK_SECRET)
    return NextResponse.json({ error: { code: 'billing_disabled' } }, { status: 404 });
  let raw: string;
  try {
    raw = await readTextLimited(req, MAX_BYTES);
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    return NextResponse.json({ error: { code: err.code } }, { status: err.status });
  }
  const v = verifyStripeSignature(
    raw,
    req.headers.get('stripe-signature'),
    config.STRIPE_WEBHOOK_SECRET,
  );
  if (!v.ok) {
    log.warn('billing.webhook_rejected', { reason: v.reason });
    return NextResponse.json(
      { error: { code: 'invalid_signature', reason: v.reason } },
      { status: 400 },
    );
  }
  let ev: IncomingEvent;
  try {
    ev = JSON.parse(raw) as IncomingEvent;
  } catch {
    return NextResponse.json({ error: { code: 'bad_json' } }, { status: 400 });
  }
  if (typeof ev?.id !== 'string' || typeof ev.type !== 'string' || typeof ev.created !== 'number')
    return NextResponse.json({ error: { code: 'bad_event' } }, { status: 400 });
  // 本番は本番の通知だけ、それ以外はテスト環境の通知だけを扱う（請求設定を混ぜない）
  if (ev.livemode !== (config.APP_ENV === 'production')) {
    log.warn('billing.webhook_mode_mismatch', { id: ev.id, livemode: ev.livemode });
    return NextResponse.json({ received: true, ignored: 'mode_mismatch' });
  }
  try {
    const r = await receiveStripeEvent(getDb(), ev);
    return NextResponse.json({ received: true, duplicate: r.duplicate });
  } catch (err) {
    log.error('billing.webhook_failed', { id: ev.id, err: String(err) });
    // 5xx なら決済サービスが再送する
    return NextResponse.json({ error: { code: 'internal' } }, { status: 500 });
  }
}
