import { describe, expect, it } from 'vitest';
import {
  MeteredProvider,
  worstCaseCallMicroYen,
  type CallLedger,
  type Pricing,
  type Settlement,
} from './budget';
import { AiError, costMicroYen, type CompletionRequest, type InferenceProvider } from './provider';
import { SimulatedProvider } from './simulated';

// D-13（再監査の指摘 3）：無料の枠の1回の依頼の上限を、推論の前に確かめるための見込み

const price = { inputYenPerMTok: 1000, outputYenPerMTok: 1000 };
const req = (content: string, maxTokens = 1000): CompletionRequest => ({
  messages: [
    { role: 'system', content: '【部分修正】' },
    { role: 'user', content },
  ],
  schemaName: 'edit',
  maxTokens,
  temperature: 0.2,
});

describe('推論1回の原価の見込み（上限）', () => {
  it('日本語・英語・韓国語の文章で、実際の原価（模擬）を下回らない', async () => {
    const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 1000 });
    for (const text of [
      '【依頼】\n製品だけ半分の速さで回して',
      '【依頼】\nMake the heading shorter '.repeat(40),
      '【依頼】\n제목을 짧게 해 주세요 '.repeat(40),
    ]) {
      const r = req(text);
      const actual = costMicroYen((await sim.complete(r)).usage, price);
      expect(worstCaseCallMicroYen(r, price)).toBeGreaterThanOrEqual(actual);
    }
  });

  it('出力の上限（maxTokens）と入力のバイト数に比例する', () => {
    const a = worstCaseCallMicroYen(req('あ', 1000), price);
    expect(worstCaseCallMicroYen(req('あ', 2000), price) - a).toBe(1000 * 1000);
    expect(worstCaseCallMicroYen(req('ああ', 1000), price) - a).toBe(3 * 1000);
  });
});

/** 試験用の記録（DB の代わり）。押さえと精算をそのまま残す */
function memoryLedger(limit: number | null) {
  const calls: { id: string; hold: number; price: Pricing; settled?: Settlement }[] = [];
  const charged = () =>
    calls.reduce(
      (n, c) =>
        n +
        (c.settled?.kind === 'confirmed'
          ? c.settled.costMicroYen
          : c.settled?.kind === 'not_dispatched'
            ? 0
            : c.hold),
      0,
    );
  const ledger: CallLedger = {
    async hold(worst, price) {
      if (limit !== null && charged() + worst > limit)
        throw new AiError('ai_run_budget', '上限', false, undefined, undefined, {
          dispatched: false,
        });
      const id = `c${calls.length + 1}`;
      calls.push({ id, hold: worst, price });
      return id;
    },
    async settle(id, outcome) {
      const c = calls.find((x) => x.id === id)!;
      if (!c.settled) c.settled = outcome;
    },
  };
  return { ledger, calls, charged };
}

/** 応答を選べる推論（利用量の報告の有無・失敗） */
function scripted(
  results: (
    | { usage: { inputTokens: number; outputTokens: number }; confirmed: boolean }
    | AiError
  )[],
) {
  let i = 0;
  let dispatched = 0;
  return {
    get dispatched() {
      return dispatched;
    },
    provider: {
      driver: 'test',
      model: 'test',
      revision: null,
      simulated: true,
      async complete() {
        dispatched += 1;
        const r = results[Math.min(i++, results.length - 1)]!;
        if (r instanceof AiError) throw r;
        return {
          text: '{}',
          usage: r.usage,
          usageConfirmed: r.confirmed,
          latencyMs: 1,
          finishReason: 'stop',
        };
      },
    },
  };
}

describe('推論1回ごとの原価の記録（MeteredProvider）', () => {
  const r = req('【依頼】\n見出しを短く');
  const worst = worstCaseCallMicroYen(r, price);
  const usage = { inputTokens: 100, outputTokens: 20 };
  const actual = costMicroYen(usage, price);

  it('確かな利用量は実際の原価で精算し、明示の 0 は 0 で精算する', async () => {
    const m = memoryLedger(null);
    const s = scripted([
      { usage, confirmed: true },
      { usage: { inputTokens: 0, outputTokens: 0 }, confirmed: true },
    ]);
    const p = new MeteredProvider(s.provider, m.ledger, price);
    await p.complete(r);
    await p.complete(r);
    expect(m.calls.map((c) => c.settled)).toEqual([
      { kind: 'confirmed', costMicroYen: actual, ...usage },
      { kind: 'confirmed', costMicroYen: 0, inputTokens: 0, outputTokens: 0 },
    ]);
    expect(m.charged()).toBe(actual);
    // 押さえに使った単価を記録に渡す（後から届いた利用量をこの単価で精算する。P1-A-002）
    expect(m.calls.map((c) => c.price)).toEqual([price, price]);
  });

  it('利用量が報告されない・不正なら、押さえた額（最悪の原価）のまま数える', async () => {
    const m = memoryLedger(null);
    const s = scripted([{ usage: { inputTokens: 0, outputTokens: 0 }, confirmed: false }]);
    await new MeteredProvider(s.provider, m.ledger, price).complete(r);
    expect(m.calls[0]!.settled).toEqual({ kind: 'unconfirmed' });
    expect(m.charged()).toBe(worst);
  });

  it('送った後の時間切れは押さえたまま、届いていない失敗は原価なし', async () => {
    const m = memoryLedger(null);
    const timeout = new AiError('ai_timeout', '時間切れ', true, undefined, undefined, {
      dispatched: true,
    });
    const refused = new AiError('ai_unavailable', '接続できない', true, undefined, undefined, {
      dispatched: false,
    });
    const s = scripted([timeout, refused]);
    const p = new MeteredProvider(s.provider, m.ledger, price);
    await expect(p.complete(r)).rejects.toBe(timeout);
    await expect(p.complete(r)).rejects.toBe(refused);
    expect(m.calls.map((c) => c.settled?.kind)).toEqual(['unconfirmed', 'not_dispatched']);
    expect(m.charged()).toBe(worst);
  });

  it('HTTP の誤りの応答（届いている）は、確かな利用量があればその原価、なければ押さえたまま（再監査の指摘 5）', async () => {
    const m = memoryLedger(null);
    const e429 = new AiError('ai_rate_limited', '混雑', true, undefined, undefined, {
      dispatched: true,
      usageConfirmed: false,
    });
    const zero = new AiError(
      'ai_rate_limited',
      '混雑',
      true,
      undefined,
      { inputTokens: 0, outputTokens: 0, calls: 1, latencyMs: 1 },
      { dispatched: true, usageConfirmed: true },
    );
    const s = scripted([e429, zero]);
    const p = new MeteredProvider(s.provider, m.ledger, price);
    await expect(p.complete(r)).rejects.toBe(e429);
    await expect(p.complete(r)).rejects.toBe(zero);
    expect(m.calls.map((c) => c.settled)).toEqual([
      { kind: 'unconfirmed' },
      { kind: 'confirmed', costMicroYen: 0, inputTokens: 0, outputTokens: 0 },
    ]);
    expect(m.charged()).toBe(worst);
  });

  it('確かめられない前の推論の押さえを数え、上限を超えるなら次の推論をしない', async () => {
    const m = memoryLedger(worst + worst - 1);
    const s = scripted([
      new AiError('ai_timeout', '時間切れ', true, undefined, undefined, { dispatched: true }),
      { usage, confirmed: true },
    ]);
    const p = new MeteredProvider(s.provider, m.ledger, price);
    await expect(p.complete(r)).rejects.toMatchObject({ code: 'ai_timeout' });
    await expect(p.complete(r)).rejects.toMatchObject({ code: 'ai_run_budget' });
    expect(s.dispatched).toBe(1);
    expect(m.charged()).toBe(worst);
  });

  it('記録の ID を要求の ID として送り、推論サービスの要求の ID を精算に添える（照合に使う。P1-D13-5）', async () => {
    const m = memoryLedger(null);
    const sent: (string | undefined)[] = [];
    const ids = ['req_ok', 'req_unknown', 'req_err'];
    const inner: InferenceProvider = {
      driver: 'test',
      model: 'test',
      revision: null,
      simulated: true,
      async complete(q) {
        sent.push(q.clientRequestId);
        const providerRequestId = ids[sent.length - 1]!;
        if (sent.length === 3)
          throw new AiError('ai_timeout', '時間切れ', true, undefined, undefined, {
            dispatched: true,
            providerRequestId,
          });
        return {
          text: '{}',
          usage,
          usageConfirmed: sent.length === 1,
          latencyMs: 1,
          finishReason: 'stop',
          providerRequestId,
        };
      },
    };
    const p = new MeteredProvider(inner, m.ledger, price);
    await p.complete(r);
    await p.complete(r);
    await expect(p.complete(r)).rejects.toBeInstanceOf(AiError);
    expect(sent).toEqual(['c1', 'c2', 'c3']);
    expect(m.calls.map((c) => c.settled)).toEqual([
      { kind: 'confirmed', costMicroYen: actual, ...usage, providerRequestId: 'req_ok' },
      { kind: 'unconfirmed', providerRequestId: 'req_unknown' },
      { kind: 'unconfirmed', providerRequestId: 'req_err' },
    ]);
  });

  it('精算の記録に失敗しても、押さえた額は残る（少なく数えない）', async () => {
    const m = memoryLedger(null);
    const errors: unknown[] = [];
    const broken: CallLedger = {
      hold: m.ledger.hold,
      settle: async () => {
        throw new Error('DB に書けない');
      },
    };
    const s = scripted([{ usage, confirmed: true }]);
    await new MeteredProvider(s.provider, broken, price, (e) => errors.push(e)).complete(r);
    expect(errors).toHaveLength(1);
    expect(m.calls[0]!.settled).toBeUndefined();
    expect(m.charged()).toBe(worst);
  });
});
