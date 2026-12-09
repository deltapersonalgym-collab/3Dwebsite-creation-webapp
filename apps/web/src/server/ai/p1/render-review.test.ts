import { applyOps, diffDocuments, type EditOp, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import type { Outcome } from '../pipeline';
import { AiError, type CompletionRequest, type InferenceProvider } from '../provider';
import { reviewAndRepair, type RenderIssue, type Reviewer } from './render-review';

const HOME = 'pg_home000001';
const HERO = 'sec_hero000001';
const LONG =
  '職人が一つずつ手で仕上げる、毎日の暮らしに寄り添う軽くて丈夫なリング型の照明の新しい定番';

/** 決まった応答を順に返す推論（試験用）。delayMs の間は中止を待つ */
function scripted(
  texts: string[],
  delayMs = 0,
): InferenceProvider & { requests: CompletionRequest[] } {
  const requests: CompletionRequest[] = [];
  return {
    driver: 'scripted',
    model: 'scripted',
    revision: null,
    simulated: true,
    requests,
    async complete(req) {
      requests.push(req);
      if (delayMs)
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, delayMs);
          req.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            reject(
              new AiError(
                'ai_timeout',
                '時間切れ',
                true,
                undefined,
                { calls: 1, inputTokens: 100, outputTokens: 0, latencyMs: delayMs },
                { dispatched: true },
              ),
            );
          });
        });
      const text = texts[Math.min(requests.length - 1, texts.length - 1)]!;
      return {
        text,
        usage: { inputTokens: 100, outputTokens: 50 },
        usageConfirmed: true,
        latencyMs: 5,
        finishReason: 'stop',
      };
    },
  };
}

/** 見出しの長さで欠陥を返す偽の描画（呼ばれた回数を数える）。fail の回で例外 */
function fakeReviewer(opts: { failAt?: number[]; maxChars?: number } = {}) {
  const max = opts.maxChars ?? 20;
  const reviewer: Reviewer & { calls: number } = {
    version: 'fake-1',
    calls: 0,
    async review(doc) {
      reviewer.calls++;
      if (opts.failAt?.includes(reviewer.calls)) throw new Error('ブラウザが起動しない');
      const hero = doc.pages[0]!.sections.find((s) => s.id === HERO)!;
      const heading = (hero.props as { heading: string }).heading;
      const issues: RenderIssue[] = [];
      if (heading.length > max)
        issues.push({
          kind: 'heading_lines',
          pageId: HOME,
          sectionId: HERO,
          viewport: 'mobile',
          measured: 5,
          limit: 3,
        });
      return issues;
    },
  };
  return reviewer;
}

/**
 * 期限・中止の試験用の描画（P1-A-005）。hangAt の回は、中止の合図が来るまで終わらない（ignoreSignal なら合図にも
 * 従わない）。合図を受けたら後片付け（cleaned）を記録する。それ以外の回は fakeReviewer と同じく欠陥を返す
 */
function hangingReviewer(opts: { hangAt: number[]; ignoreSignal?: boolean; ctaWrap?: boolean }) {
  const base = fakeReviewer();
  const reviewer: Reviewer & {
    calls: number;
    signals: (AbortSignal | undefined)[];
    cleaned: number[];
  } = {
    version: 'hanging-1',
    calls: 0,
    signals: [],
    cleaned: [],
    async review(doc, lang, signal) {
      reviewer.calls++;
      const n = reviewer.calls;
      reviewer.signals.push(signal);
      if (opts.hangAt.includes(n))
        return new Promise<RenderIssue[]>((_, reject) => {
          if (opts.ignoreSignal) return;
          signal?.addEventListener('abort', () => {
            reviewer.cleaned.push(n);
            reject(new Error('描画を中止しました'));
          });
        });
      const issues = await base.review(doc, lang, signal);
      if (opts.ctaWrap && n === 1)
        issues.push({
          kind: 'cta_wrap',
          pageId: HOME,
          sectionId: HERO,
          viewport: 'mobile',
          measured: 2,
          limit: 1,
        });
      return issues;
    },
  };
  return reviewer;
}

const setHeading = (heading: string): EditOp => ({
  op: 'update_section',
  pageId: HOME,
  sectionId: HERO,
  changes: { props: { heading } },
});

/** 長い見出しの初稿（検証済みの候補）を作る */
function draft(): { before: SiteDocument; outcome: Extract<Outcome, { status: 'applied' }> } {
  const before = editFixtureDoc();
  const ops = [setHeading(LONG)];
  const document = applyOps(before, ops).document;
  return {
    before,
    outcome: {
      status: 'applied',
      ops,
      document,
      changes: diffDocuments(before, document),
      targets: [`section:${HERO}`],
      summary: '初稿',
      notes: [],
      totals: { calls: 4, inputTokens: 4000, outputTokens: 2000, latencyMs: 100 },
    },
  };
}

const repairReply = (heading: string) =>
  JSON.stringify({
    status: 'ok',
    summary: '見出しを短くした',
    targets: [`section:${HERO}`],
    ops: [setHeading(heading)],
  });

const opts = (provider: InferenceProvider, doc: SiteDocument, signal?: AbortSignal) => ({
  provider,
  facts: [],
  doc,
  maxTokens: 1000,
  temperature: 0.2,
  ...(signal ? { signal } : {}),
});

describe('P1 の描画の確認と修正（AI_RENDER_REVIEW）', () => {
  it('欠陥の部品だけを項目の指定つきで直し、描き直して欠陥が減った候補を残す。推論は同じ合計に数える', async () => {
    const { before, outcome } = draft();
    const provider = scripted([repairReply('暮らしに寄り添うリング照明')]);
    const reviewer = fakeReviewer();
    const r = await reviewAndRepair({
      before,
      outcome,
      reviewer,
      opts: opts(provider, outcome.document),
      lang: 'ja',
      responseLocale: 'ja',
    });
    expect(reviewer.calls).toBe(2);
    expect(r.trace.initialIssues).toHaveLength(1);
    expect(r.trace.finalIssues).toEqual([]);
    expect(r.trace.rounds[0]).toMatchObject({ kept: true, repaired: [`heading_lines:${HERO}`] });
    // 修正の依頼は欠陥の部品の項目だけ
    expect(provider.requests).toHaveLength(1);
    const user = provider.requests[0]!.messages.find((m) => m.role === 'user')!.content;
    expect(user).toContain('props.heading');
    expect(user).toContain(HERO);
    expect(user).not.toContain('"id":"sec_feat000001","type":"features","props"');
    // 元の文書からの操作で、修正後の文書を再現できる
    expect(applyOps(before, r.outcome.ops).document).toEqual(r.outcome.document);
    const hero = r.outcome.document.pages[0]!.sections.find((s) => s.id === HERO)!;
    expect((hero.props as { heading: string }).heading).toBe('暮らしに寄り添うリング照明');
    // ほかの部品は初稿のまま
    expect(r.outcome.document.pages.slice(1)).toEqual(outcome.document.pages.slice(1));
    expect(r.outcome.totals).toMatchObject({ calls: 5, inputTokens: 4100, outputTokens: 2050 });
    expect(r.outcome.notes.join('')).toContain('表示の確認で 1 件');
  });

  it('描画に失敗したら、初稿をそのまま返し（推論しない）、理由を記録する', async () => {
    const { before, outcome } = draft();
    const provider = scripted([repairReply('短い見出し')]);
    const r = await reviewAndRepair({
      before,
      outcome,
      reviewer: fakeReviewer({ failAt: [1] }),
      opts: opts(provider, outcome.document),
      lang: 'ja',
      responseLocale: 'ja',
    });
    expect(provider.requests).toHaveLength(0);
    expect(r.outcome.document).toBe(outcome.document);
    expect(r.outcome.totals).toEqual(outcome.totals);
    expect(r.trace.error).toContain('描画に失敗');
  });

  it('修正しても欠陥が減らなければ初稿を残す。使った推論は数える', async () => {
    const { before, outcome } = draft();
    const provider = scripted([repairReply(`${LONG}！`)]);
    const r = await reviewAndRepair({
      before,
      outcome,
      reviewer: fakeReviewer(),
      opts: opts(provider, outcome.document),
      lang: 'ja',
      responseLocale: 'ja',
    });
    expect(r.trace.rounds[0]!.kept).toBe(false);
    expect(r.outcome.document).toBe(outcome.document);
    expect(r.outcome.ops).toEqual(outcome.ops);
    expect(r.outcome.totals.calls).toBe(5);
    expect(r.outcome.notes).toEqual([]);
  });

  it('修正の出力が範囲外（ほかの部品の変更）なら採らず、初稿を残す', async () => {
    const { before, outcome } = draft();
    const provider = scripted([
      JSON.stringify({
        status: 'ok',
        summary: '',
        targets: [`section:${HERO}`],
        ops: [
          setHeading('短い見出し'),
          {
            op: 'update_section',
            pageId: HOME,
            sectionId: 'sec_text000001',
            changes: { props: { heading: '書き換え' } },
          },
        ],
      }),
    ]);
    const r = await reviewAndRepair({
      before,
      outcome,
      reviewer: fakeReviewer(),
      opts: opts(provider, outcome.document),
      lang: 'ja',
      responseLocale: 'ja',
    });
    expect(r.outcome.document).toBe(outcome.document);
    expect(r.trace.rounds[0]!.failed[0]).toMatch(/^heading_lines:sec_hero000001:/);
    expect(r.outcome.totals.calls).toBe(5);
  });

  it('描き直しに失敗したら、修正前の候補を残す', async () => {
    const { before, outcome } = draft();
    const r = await reviewAndRepair({
      before,
      outcome,
      reviewer: fakeReviewer({ failAt: [2] }),
      opts: opts(scripted([repairReply('短い見出し')]), outcome.document),
      lang: 'ja',
      responseLocale: 'ja',
    });
    expect(r.outcome.document).toBe(outcome.document);
    expect(r.trace.error).toContain('描き直しに失敗');
    expect(r.outcome.totals.calls).toBe(5);
  });

  it('時間の上限で修正の推論を打ち切り、初稿を残す（打ち切った推論も数える）', async () => {
    const { before, outcome } = draft();
    const r = await reviewAndRepair({
      before,
      outcome,
      reviewer: fakeReviewer(),
      opts: opts(scripted([repairReply('短い見出し')], 5_000), outcome.document),
      lang: 'ja',
      responseLocale: 'ja',
      budget: { timeMs: 50 },
    });
    expect(r.outcome.document).toBe(outcome.document);
    expect(r.trace.rounds[0]!.failed[0]).toBe(`heading_lines:${HERO}:ai_timeout`);
    expect(r.outcome.totals.calls).toBe(5);
    expect(r.trace.ms).toBeLessThan(2_000);
  });

  it('利用者の中止はそのまま伝える', async () => {
    const { before, outcome } = draft();
    const ctl = new AbortController();
    const p = reviewAndRepair({
      before,
      outcome,
      reviewer: fakeReviewer(),
      opts: opts(scripted([repairReply('短い見出し')], 5_000), outcome.document, ctl.signal),
      lang: 'ja',
      responseLocale: 'ja',
    });
    setTimeout(() => ctl.abort(), 20);
    await expect(p).rejects.toBeInstanceOf(AiError);
  });

  describe('1 つの期限（P1-A-005）', () => {
    it('最初の描画で期限が来たら、描画を中止させて検証済みの初稿を返す（推論しない）', async () => {
      const { before, outcome } = draft();
      const provider = scripted([repairReply('短い見出し')]);
      const reviewer = hangingReviewer({ hangAt: [1] });
      const t0 = Date.now();
      const r = await reviewAndRepair({
        before,
        outcome,
        reviewer,
        opts: opts(provider, outcome.document),
        lang: 'ja',
        responseLocale: 'ja',
        budget: { timeMs: 60 },
      });
      expect(Date.now() - t0).toBeLessThan(2_000);
      expect(r.outcome.document).toBe(outcome.document);
      expect(r.outcome.totals.calls).toBe(4);
      expect(r.trace.expired).toBe('initial_render');
      expect(r.trace.error).toMatch(/最初の描画/);
      expect(provider.requests).toHaveLength(0);
      // 描画の部品に期限の合図を渡し、部品は後片付けをした
      expect(reviewer.signals[0]?.aborted).toBe(true);
      expect(reviewer.cleaned).toEqual([1]);
    });

    it('描画の部品が合図に従わなくても、期限で先へ進み検証済みの初稿を返す', async () => {
      const { before, outcome } = draft();
      const provider = scripted([repairReply('短い見出し')]);
      const t0 = Date.now();
      const r = await reviewAndRepair({
        before,
        outcome,
        reviewer: hangingReviewer({ hangAt: [1], ignoreSignal: true }),
        opts: opts(provider, outcome.document),
        lang: 'ja',
        responseLocale: 'ja',
        budget: { timeMs: 60 },
      });
      expect(Date.now() - t0).toBeLessThan(2_000);
      expect(r.outcome.document).toBe(outcome.document);
      expect(r.trace.expired).toBe('initial_render');
      expect(provider.requests).toHaveLength(0);
    });

    it('描き直しで期限が来たら、描き直しを中止させ、修正前の最良の候補を残す（その後の推論はしない）', async () => {
      const { before, outcome } = draft();
      const provider = scripted([repairReply('短い見出し')]);
      const reviewer = hangingReviewer({ hangAt: [2] });
      const r = await reviewAndRepair({
        before,
        outcome,
        reviewer,
        opts: opts(provider, outcome.document),
        lang: 'ja',
        responseLocale: 'ja',
        budget: { timeMs: 150, maxRounds: 2 },
      });
      expect(r.outcome.document).toBe(outcome.document);
      expect(r.trace.expired).toBe('rerender');
      expect(r.trace.rounds).toHaveLength(1);
      expect(r.trace.rounds[0]).toMatchObject({ repaired: [`heading_lines:${HERO}`], kept: false });
      // 修正の推論 1 回だけ（期限の後に推論を始めない）。使った推論は数える
      expect(provider.requests).toHaveLength(1);
      expect(r.outcome.totals.calls).toBe(5);
      expect(reviewer.calls).toBe(2);
      expect(reviewer.signals[1]?.aborted).toBe(true);
      expect(reviewer.cleaned).toEqual([2]);
    });

    it('修正の推論の途中で期限が来たら、残りの修正の推論を始めず、描き直さずに初稿を残す', async () => {
      const { before, outcome } = draft();
      const provider = scripted([repairReply('短い見出し')], 5_000);
      const reviewer = hangingReviewer({ hangAt: [], ctaWrap: true });
      const r = await reviewAndRepair({
        before,
        outcome,
        reviewer,
        opts: opts(provider, outcome.document),
        lang: 'ja',
        responseLocale: 'ja',
        budget: { timeMs: 60 },
      });
      expect(r.outcome.document).toBe(outcome.document);
      expect(r.trace.expired).toBe('repair');
      // 見出しの修正（期限で中止）だけを送り、ボタンの修正は送らない
      expect(provider.requests).toHaveLength(1);
      expect(provider.requests[0]!.signal?.aborted).toBe(true);
      expect(r.trace.rounds[0]!.failed).toEqual([
        `heading_lines:${HERO}:ai_timeout`,
        `cta_wrap:${HERO}:deadline`,
      ]);
      expect(reviewer.calls).toBe(1);
      expect(r.outcome.totals.calls).toBe(5);
    });

    it('利用者の中止は、最初の描画の途中でもそのまま伝える（初稿と確認の使用量を合わせて）', async () => {
      const { before, outcome } = draft();
      const ctl = new AbortController();
      const reviewer = hangingReviewer({ hangAt: [1] });
      const p = reviewAndRepair({
        before,
        outcome,
        reviewer,
        opts: opts(scripted([repairReply('短い見出し')]), outcome.document, ctl.signal),
        lang: 'ja',
        responseLocale: 'ja',
      });
      setTimeout(() => ctl.abort(), 20);
      const err = await p.catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AiError);
      expect((err as AiError).code).toBe('ai_cancelled');
      expect((err as AiError).usage?.calls).toBe(4);
      expect(reviewer.cleaned).toEqual([1]);
    });

    it('利用者の中止は、描き直しの途中でもそのまま伝える（修正の推論も数える）', async () => {
      const { before, outcome } = draft();
      const ctl = new AbortController();
      const reviewer = hangingReviewer({ hangAt: [2] });
      const p = reviewAndRepair({
        before,
        outcome,
        reviewer,
        opts: opts(scripted([repairReply('短い見出し')]), outcome.document, ctl.signal),
        lang: 'ja',
        responseLocale: 'ja',
      });
      const timer = setInterval(() => {
        if (reviewer.calls >= 2) {
          clearInterval(timer);
          ctl.abort();
        }
      }, 5);
      const err = await p.catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AiError);
      expect((err as AiError).usage?.calls).toBe(5);
      expect(reviewer.cleaned).toEqual([2]);
    });
  });

  it('欠陥がなければ推論も描き直しもしない', async () => {
    const { before, outcome } = draft();
    const provider = scripted([repairReply('短い見出し')]);
    const reviewer = fakeReviewer({ maxChars: 200 });
    const r = await reviewAndRepair({
      before,
      outcome,
      reviewer,
      opts: opts(provider, outcome.document),
      lang: 'ja',
      responseLocale: 'ja',
    });
    expect(reviewer.calls).toBe(1);
    expect(provider.requests).toHaveLength(0);
    expect(r.outcome.document).toBe(outcome.document);
    expect(r.trace.rounds).toEqual([]);
  });
});
