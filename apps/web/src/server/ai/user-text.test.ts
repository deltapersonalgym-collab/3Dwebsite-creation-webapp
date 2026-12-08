import { describe, expect, it } from 'vitest';
import { editFixtureDoc, lightingFacts } from './fixtures';
import { runDraft } from './pipeline';
import { SimulatedProvider } from './simulated';
import { AI_TEXT, localizedChanges } from './user-text';

const KANA = /[぀-ヿ]/;
const sim = () => new SimulatedProvider({ latencyMs: 0, timeoutMs: 50 });

describe('AI の結果の説明は依頼した人の管理画面の言語で出す', () => {
  it.each(['en', 'ko'] as const)(
    '初稿の要約・変更の一覧（%s）に日本語が混ざらない（サイトの文章は別）',
    async (loc) => {
      const r = await runDraft({
        maxTokens: 4000,
        temperature: 0.2,
        provider: sim(),
        facts: lightingFacts(),
        doc: editFixtureDoc(),
        brief:
          '店舗やオフィス向けのリング型LED照明「リングライト R1」を紹介し、資料請求につなげたい。',
        currentSiteName: '新しいサイト',
        responseLocale: loc,
      });
      expect(r.status).toBe('applied');
      if (r.status !== 'applied') return;
      expect(r.summary).toBe(AI_TEXT.draftSummary[loc](r.document.pages.length));
      expect(r.summary).not.toMatch(KANA);
      // 変更の一覧の説明（ページ名などサイトの文章の引用は除いて判定する）
      for (const c of localizedChanges(r.changes, loc)) {
        expect(c.label.replace(/[“「][^”」]*[”」]/g, '')).not.toMatch(KANA);
      }
    },
  );

  it('日本語の画面では従来どおりの説明', () => {
    expect(AI_TEXT.draftSummary.ja(3)).toBe('初稿を作成しました（3ページ）');
    expect(AI_TEXT.translationSummary.ja('ko', 40)).toBe('韓国語の訳（下書き）を作成：40項目');
    expect(AI_TEXT.translationSummary.ko('en', 2)).toBe('영어 번역(초안)을 만들었습니다: 2항목');
    expect(AI_TEXT.translationSummary.en('ko', 1)).toBe('Drafted the Korean translation: 1 item');
  });
});
