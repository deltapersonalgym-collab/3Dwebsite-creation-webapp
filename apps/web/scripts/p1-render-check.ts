// P1 の描画の確認と修正（AI_RENDER_REVIEW）の実際の描画での確認（e2e/p1-render-review.spec.ts から呼ぶ）。
// 公開ページと同じ描画（renderPublishedPage と build 済みの公開用の実行部品）をブラウザで PC・スマホの大きさに開き、
// 長い見出し・折り返す主ボタンを見つけ、その項目だけを直し、描き直した結果を JSON で出す。推論は決まった応答（試験用）。
// Playwright の試験の実行器は JSX を独自に変換するため、描画は別のプロセス（tsx）で動かす。
import { applyOps, diffDocuments, type EditOp, type SiteDocument } from '@mirai/site-schema';
import { editFixtureDoc } from '../src/server/ai/fixtures';
import type { Outcome } from '../src/server/ai/pipeline';
import type { InferenceProvider } from '../src/server/ai/provider';
import { BrowserRenderer } from '../src/server/ai/p1/browser-reviewer';
import { reviewAndRepair } from '../src/server/ai/p1/render-review';

const HOME = 'pg_home000001';
const HERO = 'sec_hero000001';
const set = (props: Record<string, unknown>): EditOp => ({
  op: 'update_section',
  pageId: HOME,
  sectionId: HERO,
  changes: { props },
});

/** 依頼された項目（見出し・主ボタンの文）に合わせて、短い文に直す応答を返す */
/** 依頼ごとに直す項目（推論の後に会話へ応答が足されるので、依頼の時に記録する） */
const requests: ('cta' | 'heading')[] = [];
const provider: InferenceProvider = {
  driver: 'scripted',
  model: 'scripted',
  revision: null,
  simulated: true,
  async complete(req) {
    const user = req.messages.filter((m) => m.role === 'user').at(-1)!.content;
    const cta = user.includes('props.primaryCta.label');
    requests.push(cta ? 'cta' : 'heading');
    const op = cta
      ? set({
          primaryCta: { label: '資料を請求', action: { type: 'page', pageId: 'pg_cont000001' } },
        })
      : set({ heading: '空間を照らす、静かな光' });
    return {
      text: JSON.stringify({ status: 'ok', summary: '', targets: [`section:${HERO}`], ops: [op] }),
      usage: { inputTokens: 100, outputTokens: 40 },
      usageConfirmed: true,
      latencyMs: 1,
      finishReason: 'stop',
    };
  },
};

const r = new BrowserRenderer();
try {
  const before = editFixtureDoc();
  const clean = await r.review(before, 'ja');
  const ops = [
    set({
      heading:
        '職人が一つずつ手で仕上げる、毎日の暮らしに寄り添う軽くて丈夫な照明の新しい定番を、店舗とオフィスへ',
      primaryCta: {
        label: '今すぐ無料で資料をダウンロードしてご検討ください',
        action: { type: 'page', pageId: 'pg_cont000001' },
      },
    }),
  ];
  const document: SiteDocument = applyOps(before, ops).document;
  const outcome: Extract<Outcome, { status: 'applied' }> = {
    status: 'applied',
    ops,
    document,
    changes: [],
    targets: [`section:${HERO}`],
    summary: '',
    notes: [],
    totals: { calls: 4, inputTokens: 0, outputTokens: 0, latencyMs: 0 },
  };
  const res = await reviewAndRepair({
    before,
    outcome,
    reviewer: r,
    opts: { provider, facts: [], doc: document, maxTokens: 1000, temperature: 0.2 },
    lang: 'ja',
    responseLocale: 'ja',
  });
  const replayed =
    JSON.stringify(applyOps(before, res.outcome.ops).document) ===
    JSON.stringify(res.outcome.document);
  // 修正の前の初稿からの変更が、見出しの部品の中だけ
  const othersUnchanged = diffDocuments(document, res.outcome.document).every(
    (c) => c.sectionId === HERO,
  );
  console.log(
    JSON.stringify({
      clean,
      initial: res.trace.initialIssues,
      final: res.trace.finalIssues,
      rounds: res.trace.rounds.map((x) => ({
        kept: x.kept,
        repaired: x.repaired,
        failed: x.failed,
      })),
      requests,
      calls: res.outcome.totals.calls,
      replayed,
      othersUnchanged,
      ms: res.trace.ms,
    }),
  );
} finally {
  await r.close();
}
