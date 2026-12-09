import { afterEach, describe, expect, it } from 'vitest';
import { resetConfigForTests } from '../config';
import { aiPricing, dispatchPricing } from '.';

// P1-A-002：設定の読み込み（process.env → getConfig）から、推論に使う単価までを確かめる。
// 単価が分からない実推論は null（呼び出し側は推論を始めない）。0 は明示の無料
const KEYS = ['AI_PRICE_INPUT_YEN_PER_MTOK', 'AI_PRICE_OUTPUT_YEN_PER_MTOK'] as const;

function withPrices(input: string | undefined, output: string | undefined) {
  for (const [k, v] of [
    [KEYS[0], input],
    [KEYS[1], output],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetConfigForTests();
}

afterEach(() => withPrices(undefined, undefined));

describe('推論の単価（P1-A-002）', () => {
  it.each([
    ['両方とも未設定', undefined, undefined],
    ['入力だけ未設定', undefined, '120'],
    ['出力だけ未設定', '30', undefined],
    ['入力が空', '', '120'],
    ['入力が空白だけ', '   ', '120'],
  ])('%s：単価が分からない（実推論は null、模擬は未設定を 0）', (_name, input, output) => {
    withPrices(input, output);
    expect(aiPricing()).toBeNull();
    expect(dispatchPricing(false)).toBeNull();
    const sim = dispatchPricing(true)!;
    expect(sim.inputYenPerMTok).toBe(input?.trim() ? Number(input) : 0);
    expect(sim.outputYenPerMTok).toBe(output?.trim() ? Number(output) : 0);
  });

  it('明示の 0 は無料の単価として実推論にも使う（未設定と区別する）', () => {
    withPrices('0', '0');
    expect(aiPricing()).toEqual({ inputYenPerMTok: 0, outputYenPerMTok: 0 });
    expect(dispatchPricing(false)).toEqual({ inputYenPerMTok: 0, outputYenPerMTok: 0 });
  });

  it('有料の単価はそのまま実推論・模擬の両方に使う', () => {
    withPrices('30', '120');
    expect(dispatchPricing(false)).toEqual({ inputYenPerMTok: 30, outputYenPerMTok: 120 });
    expect(dispatchPricing(true)).toEqual({ inputYenPerMTok: 30, outputYenPerMTok: 120 });
  });
});
