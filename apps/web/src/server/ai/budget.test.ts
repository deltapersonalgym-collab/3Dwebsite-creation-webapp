import { describe, expect, it } from 'vitest';
import { BudgetedProvider, worstCaseCallMicroYen } from './budget';
import { AiError, costMicroYen, type CompletionRequest } from './provider';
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

describe('1回の依頼の上限を守る推論', () => {
  it('これまでの原価と次の推論の見込みが上限を超えるなら、推論をせずに止める（再試行しない）', async () => {
    let calls = 0;
    const inner = new SimulatedProvider({ latencyMs: 0, timeoutMs: 1000 });
    const counting = {
      driver: inner.driver,
      model: inner.model,
      revision: inner.revision,
      simulated: true,
      complete: (r: CompletionRequest) => {
        calls += 1;
        return inner.complete(r);
      },
    };
    const r = req('【依頼】\n見出しを短く');
    const worst = worstCaseCallMicroYen(r, price);
    const ok = new BudgetedProvider(counting, {
      limitMicroYen: worst,
      spentBeforeMicroYen: 0,
      price,
      message: '上限',
    });
    await ok.complete(r);
    expect(calls).toBe(1);
    // 2回目は1回目の原価の分だけ足りない
    await expect(ok.complete(r)).rejects.toMatchObject({ code: 'ai_run_budget', retryable: false });
    expect(calls).toBe(1);
    // 前の試行の原価も数える
    const next = new BudgetedProvider(counting, {
      limitMicroYen: worst,
      spentBeforeMicroYen: 1,
      price,
      message: '上限',
    });
    const err = await next.complete(r).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(calls).toBe(1);
  });
});
