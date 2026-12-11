// 描画の確認と修正（AI_RENDER_REVIEW）の、あり・なしの対の比較（同じ初稿で比べる）。
//   pnpm exec tsx scripts/ai-review-compare.ts --docs-dir <--review on の評価の出力> [--out compare.md]
// `pnpm ai:eval --suite … --pipeline p1 --review on --docs-dir <dir>` が書いた初稿ごとの trace.json に残した「確認の前の
// 候補（candidateOps）」から確認なしの文書を作り、確認ありの文書（after.json）と同じ採点（scoreDraft）で比べる。
// 表示の欠陥（確認の前後）、修正の推論の回数、確認の段の時間も並べる。推論の回数・時間は評価の結果（result.json）の値。
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { applyOps, type EditOp, type SiteDocument } from '@mirai/site-schema';
import type { CaseResult } from '../src/server/ai/eval/suite';
import { scoreDraft } from '../src/server/ai/eval/rubric';
import { DEV_DRAFTS } from '../src/server/ai/eval/set-dev';
import { HELDOUT_DRAFTS } from '../src/server/ai/eval/set-heldout';
import type { ReviewTrace } from '../src/server/ai/p1/render-review';
import type { Outcome } from '../src/server/ai/pipeline';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { 'docs-dir': { type: 'string' }, out: { type: 'string' } },
});
const dir = values['docs-dir'];
if (!dir) {
  console.error('使い方: tsx scripts/ai-review-compare.ts --docs-dir <dir> [--out compare.md]');
  process.exit(2);
}
const cases = new Map([...DEV_DRAFTS, ...HELDOUT_DRAFTS].map((c) => [c.id, c]));

const rows: string[] = [];
const sum = {
  n: 0,
  passOff: 0,
  passOn: 0,
  defectsOff: 0,
  defectsOn: 0,
  repairCalls: 0,
  ms: [] as number[],
};
for (const name of readdirSync(dir).sort()) {
  const m = /^(.+)-(\d+)$/.exec(name);
  const c = m && cases.get(m[1]!);
  if (!c) continue;
  const res = JSON.parse(readFileSync(path.join(dir, name, 'result.json'), 'utf8')) as CaseResult;
  const tf = path.join(dir, name, 'trace.json');
  const trace = existsSync(tf)
    ? (JSON.parse(readFileSync(tf, 'utf8')) as { review?: ReviewTrace; candidateOps?: EditOp[] })
    : {};
  if (!trace.review || !trace.candidateOps) {
    rows.push(
      `| ${c.id} | ${c.lang} | ${c.family ?? '—'} | （確認の前に失敗：${res.status}） | | | | | |`,
    );
    continue;
  }
  // 評価で使った元の文書（ID は実行ごとに違うので、評価が書いたものを使う）
  const base = JSON.parse(
    readFileSync(path.join(dir, name, 'before.json'), 'utf8'),
  ) as SiteDocument;
  const snapshot = JSON.stringify(base);
  const offDoc = applyOps(base, trace.candidateOps).document;
  const onDoc = JSON.parse(readFileSync(path.join(dir, name, 'after.json'), 'utf8'));
  const outcome = (document: typeof offDoc): Outcome => ({
    status: 'applied',
    ops: [],
    document,
    changes: [],
    targets: [],
    summary: '',
    notes: res.notes,
    totals: { calls: 0, inputTokens: 0, outputTokens: 0, latencyMs: 0 },
  });
  const passOf = (doc: typeof offDoc) =>
    scoreDraft(c, base, snapshot, { kind: 'outcome', outcome: outcome(doc) }).every((x) => x.ok);
  const off = passOf(offDoc);
  const on = passOf(onDoc);
  const t = trace.review;
  const repairCalls = t.rounds.reduce((n, r) => n + r.repaired.length + r.failed.length, 0);
  const d0 = t.initialIssues?.length ?? 0;
  const d1 = t.finalIssues?.length ?? 0;
  sum.n++;
  sum.passOff += off ? 1 : 0;
  sum.passOn += on ? 1 : 0;
  sum.defectsOff += d0;
  sum.defectsOn += d1;
  sum.repairCalls += repairCalls;
  sum.ms.push(t.ms);
  const kinds = (t.initialIssues ?? []).map((i) => `${i.kind}/${i.viewport}`).join(', ') || 'なし';
  rows.push(
    `| ${c.id} | ${c.lang} | ${c.family ?? '—'} | ${off ? '合格' : '不合格'} | ${on ? '合格' : '不合格'} | ${d0} → ${d1} | ${kinds} | ${repairCalls} | ${t.ms} |${t.error ? ` ${t.error}` : ''}`,
  );
}
const p = (xs: number[], q: number) =>
  xs.length
    ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(q * xs.length) - 1)]
    : 0;
const report = [
  `# 描画の確認と修正：あり・なしの対の比較（${path.basename(path.resolve(dir))}）`,
  '',
  '同じ初稿（確認の前の候補）で、確認なし（AI_RENDER_REVIEW=off）と確認あり（on）を同じ採点で比べる。',
  '',
  '| 項目 | 確認なし | 確認あり |',
  '|---|---|---|',
  `| 初稿の指示達成（採点） | ${sum.passOff}/${sum.n} | ${sum.passOn}/${sum.n} |`,
  `| 表示の欠陥の数（合計） | ${sum.defectsOff} | ${sum.defectsOn} |`,
  `| 修正の推論の回数（合計） | 0 | ${sum.repairCalls} |`,
  `| 確認の段の時間 p50 ／ p95（ms） | 0 | ${p(sum.ms, 0.5)} ／ ${p(sum.ms, 0.95)} |`,
  '',
  '| 課題 | 言語 | 系統 | 確認なし | 確認あり | 欠陥（前 → 後） | 見つけた欠陥 | 修正の推論 | 確認の時間（ms） |',
  '|---|---|---|---|---|---|---|---|---|',
  ...rows,
  '',
].join('\n');
if (values.out) writeFileSync(values.out, report);
else console.log(report);
