import { describe, expect, it } from 'vitest';
import { SimulatedProvider } from '../simulated';
import { formatReport, runEval } from './run';
import { DRAFT_TASKS, EDIT_TASKS } from './tasks';

describe('AI評価の採点手順（模擬推論で確認）', () => {
  it('初稿10件以上（英語・韓国語を含む）・部分編集10件以上を採点し、基準・待ち時間・費用を集計する', async () => {
    expect(DRAFT_TASKS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(DRAFT_TASKS.map((t) => t.lang ?? 'ja'))).toEqual(new Set(['ja', 'en', 'ko']));
    expect(EDIT_TASKS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(DRAFT_TASKS.map((t) => t.useCase))).toEqual(
      new Set(['商品紹介', 'サービス企業', '空間展示']),
    );
    const s = await runEval({
      provider: new SimulatedProvider({ latencyMs: 0, timeoutMs: 1000 }),
      pricing: { inputYenPerMTok: 30, outputYenPerMTok: 120 },
      maxTokens: 4000,
      temperature: 0.2,
    });
    const failed = s.results.filter((r) => !r.pass).map((r) => `${r.id}: ${r.reasons.join('；')}`);
    expect(failed).toEqual([]);
    expect(s.criteria.every((c) => c.ok)).toBe(true);
    expect(s.simulated).toBe(true);
    expect(s.costYen.perSuccess).toBeGreaterThan(0);
    const md = formatReport(s, { monthlyBudgetYen: 3000 });
    expect(md).toContain('模擬推論の結果です');
    expect(md).toContain('| D01 |');
  });

  it('指示と違う変更・無関係な変更・破損を不合格にする（採点が甘くないこと）', async () => {
    // すべての依頼に「テーマ色も変える」応答を返す推論
    const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 1000 });
    const noisy = {
      driver: 'test',
      model: 'noisy',
      revision: null,
      simulated: true,
      complete: (req: Parameters<SimulatedProvider['complete']>[0]) =>
        sim.complete({
          ...req,
          messages: req.messages.map((m, i) =>
            i === 1 ? { ...m, content: `${m.content}\n[[sim:unrelated]]` } : m,
          ),
        }),
    };
    const s = await runEval({
      provider: noisy,
      pricing: { inputYenPerMTok: 0, outputYenPerMTok: 0 },
      maxTokens: 4000,
      temperature: 0.2,
      only: ['E01', 'E06'],
    });
    // 範囲検査で保存されない（ai_out_of_scope）ため、いずれも不合格
    expect(s.results.map((r) => [r.id, r.pass])).toEqual([
      ['E01', false],
      ['E06', false],
    ]);
    expect(s.criteria.find((c) => c.name.startsWith('部分編集'))!.ok).toBe(false);
  });
});
