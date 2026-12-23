import { describe, expect, it } from 'vitest';
import { parseForm } from '../../../test/fake-stripe';
import {
  encodeForm,
  signStripePayload,
  StripeClient,
  StripeApiError,
  verifyStripeSignature,
} from './stripe';

describe('決済サービスの API', () => {
  it('入れ子の値を Stripe の形式に変換する（往復で同じになる）', () => {
    const body = encodeForm({
      mode: 'subscription',
      line_items: [{ price: 'price_1', quantity: 1 }],
      metadata: { org_id: 'o-1', plan: 'スタンダード' },
      skip: undefined,
      cancel_at_period_end: false,
    });
    expect(body).toContain('line_items%5B0%5D%5Bprice%5D=price_1');
    expect(parseForm(body)).toEqual({
      mode: 'subscription',
      line_items: { '0': { price: 'price_1', quantity: '1' } },
      metadata: { org_id: 'o-1', plan: 'スタンダード' },
      cancel_at_period_end: 'false',
    });
  });

  it('Webhook の署名：正しい署名だけを受け、改ざん・古い時刻・形式違いは拒否する', () => {
    const secret = 'whsec_abc';
    const body = '{"id":"evt_1"}';
    const t = 1_800_000_000;
    const header = signStripePayload(body, secret, t);
    expect(verifyStripeSignature(body, header, secret, { now: t + 10 })).toEqual({ ok: true });
    expect(verifyStripeSignature(`${body} `, header, secret, { now: t })).toEqual({
      ok: false,
      reason: 'mismatch',
    });
    expect(verifyStripeSignature(body, header, 'whsec_other', { now: t })).toEqual({
      ok: false,
      reason: 'mismatch',
    });
    expect(verifyStripeSignature(body, header, secret, { now: t + 301 })).toEqual({
      ok: false,
      reason: 'stale',
    });
    expect(verifyStripeSignature(body, null, secret)).toEqual({ ok: false, reason: 'missing' });
    expect(verifyStripeSignature(body, 't=abc,v1=zz', secret)).toEqual({
      ok: false,
      reason: 'malformed',
    });
    // 鍵の切り替え中は複数の署名が付く。どれかが合えばよい
    const rotated = `${header},v1=${'0'.repeat(64)}`;
    expect(verifyStripeSignature(body, rotated, secret, { now: t })).toEqual({ ok: true });
  });

  it('5xx・通信の失敗は冪等な要求だけ1回再送し、4xx は再送しない', async () => {
    const calls: { method: string; key: string | null }[] = [];
    let status = 500;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>;
      calls.push({ method: String(init.method), key: h['idempotency-key'] ?? null });
      return new Response(JSON.stringify({ error: { message: 'x', code: 'c' } }), { status });
    }) as typeof fetch;
    const c = new StripeClient({
      secretKey: 'sk_test_x',
      apiBase: 'http://stripe.test',
      fetchImpl,
    });
    await expect(c.retrievePrice('price_1')).rejects.toBeInstanceOf(StripeApiError);
    expect(calls).toHaveLength(2);
    calls.length = 0;
    await expect(
      c.createPortalSession({ customer: 'cus_1', returnUrl: 'https://x', locale: 'ja' }),
    ).rejects.toMatchObject({ retryable: true });
    // 冪等キーのない変更は再送しない（二重に作らないため）
    expect(calls).toHaveLength(1);
    calls.length = 0;
    status = 400;
    await expect(c.setCancelAtPeriodEnd('sub_1', true, 'k')).rejects.toMatchObject({
      retryable: false,
      status: 400,
    });
    expect(calls).toEqual([{ method: 'POST', key: 'k' }]);
    calls.length = 0;
    // The first attempt is still at work at Stripe
    status = 409;
    await expect(c.setCancelAtPeriodEnd('sub_1', true, 'k')).rejects.toMatchObject({
      retryable: true,
      status: 409,
    });
    expect(calls).toHaveLength(2);
  });

  it('gives all requests together only the time that is left', async () => {
    let left = 5_000;
    let calls = 0;
    const c = new StripeClient({
      secretKey: 'sk_test_x',
      apiBase: 'http://stripe.test',
      timeLeftMs: () => left,
      fetchImpl: (async () => {
        calls++;
        left -= 3_000;
        throw new Error('no answer');
      }) as typeof fetch,
    });
    // After the first attempt 2 seconds are left, after the second one nothing
    await expect(c.retrievePrice('price_1')).rejects.toMatchObject({ retryable: true });
    expect(calls).toBe(2);
    await expect(c.retrievePrice('price_1')).rejects.toMatchObject({
      code: 'timeout',
      retryable: true,
    });
    expect(calls).toBe(2);
  });

  it('counts an answer that breaks off as no answer', async () => {
    const c = new StripeClient({
      secretKey: 'sk_test_x',
      apiBase: 'http://stripe.test',
      fetchImpl: (async () =>
        new Response(
          new ReadableStream({ start: (body) => body.error(new Error('gone')) }),
        )) as typeof fetch,
    });
    await expect(c.retrievePrice('price_1')).rejects.toMatchObject({
      code: 'network',
      retryable: true,
    });
  });
});
