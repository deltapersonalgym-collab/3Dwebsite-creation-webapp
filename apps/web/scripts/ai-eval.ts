// AI品質・費用・待ち時間の評価（R03）。設定済みの推論（AI_DRIVER など）で固定課題を実行し、評価表を出力する。
//   pnpm ai:eval                       … M04 の固定課題（D01〜D13・E01〜E13）を1回ずつ（従来の評価表）
//   pnpm ai:eval --repeat 3            … 各課題を3回（待ち時間の分布を見る）
//   pnpm ai:eval --only D01,E01        … 一部の課題だけ
//   pnpm ai:eval --out ../../docs/evidence/m04/eval.md --json eval.json --strict
// P1 の評価（docs/evaluations/p1/PROTOCOL.md）：
//   pnpm ai:eval --suite heldout --pipeline p0|p1|design|design+p1 [--review on] [--label local-real-model] [--docs-dir out/]
//     heldout は R03 の判定の集合（suites.ts の ACCEPTANCE_SUITE）。退役した集合は版の名前で指定する
//     （--suite heldout-2026-12-09.1。診断だけ。評価表と manifest に「R03 の判定に使えない」と書く）
//     design … 製品の既定の初稿（AI_DRAFT=design）と P0 の部分修正。design+p1 は P1 の部分修正
//     --review on（= --pipeline p1+review）… P1 の初稿を描いて測れる欠陥を直す（AI_RENDER_REVIEW。Chromium が要る）
//   pnpm ai:eval --suite dev --pipeline p1 --out p1-dev.md --json p1-dev.json
//   pnpm ai:eval --write-freeze        … R03 の判定の集合の凍結の記録を書く（候補の評価の前に 1 回だけ。既にあれば書かない）
//   --transcript out.jsonl              … 推論ごとの依頼・直しの依頼・モデルの出力を書く（誤りの分類の証跡）
// 模擬推論（AI_DRIVER=simulated）の結果は評価表の先頭に「模擬」と明記される。実モデルの評価は D-05 の決定後。
// pnpm は `pnpm ai:eval -- --out …` の `--` もそのまま渡すため、`--` は読み飛ばす。
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadEnv } from '../src/server/env-loader';

loadEnv();
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    repeat: { type: 'string', default: '1' },
    only: { type: 'string' },
    out: { type: 'string' },
    json: { type: 'string' },
    strict: { type: 'boolean', default: false },
    suite: { type: 'string' },
    pipeline: { type: 'string', default: 'p0' },
    review: { type: 'string', default: 'off' },
    label: { type: 'string' },
    'docs-dir': { type: 'string' },
    'write-freeze': { type: 'boolean', default: false },
    transcript: { type: 'string' },
  },
});

const write = (file: string, body: string) => {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  writeFileSync(file, body);
  console.error(`出力: ${file}`);
};

if (values['write-freeze']) {
  const { existsSync } = await import('node:fs');
  const { currentFreeze, freezeFileOf } = await import('../src/server/ai/eval/freeze');
  const { ACCEPTANCE_SUITE, HELDOUT_SUITES } = await import('../src/server/ai/eval/suites');
  const { SET_PROVENANCE } = await import('../src/server/ai/eval/cases');
  const file = freezeFileOf(ACCEPTANCE_SUITE);
  // 凍結は 1 回だけ（候補の評価の前）。課題・採点・決まりを変えたら版を上げて新しいファイルにする
  if (existsSync(file)) {
    console.error(`${file} はすでにある（凍結し直さない。変えるなら版を上げる）`);
    process.exit(2);
  }
  const retired = HELDOUT_SUITES.filter((s) => s.status === 'retired');
  const rec = {
    ...currentFreeze(ACCEPTANCE_SUITE),
    frozenAt: new Date().toISOString(),
    frozenBeforeCandidateEvaluation: true,
    note: ACCEPTANCE_SUITE.note,
    provenance: SET_PROVENANCE,
    supersedes: {
      heldoutVersion: retired.map((s) => s.version).join(','),
      files: retired.flatMap((s) => s.freezeFiles),
      reason: retired.map((s) => s.note).join(' '),
    },
  };
  write(file, `${JSON.stringify(rec, null, 2)}\n`);
  process.exit(0);
}

const { getConfig } = await import('../src/server/config');
const { dispatchPricing, getProvider } = await import('../src/server/ai');

const c = getConfig();
/**
 * --transcript file.jsonl：推論ごとに、依頼（「### 依頼」の文）・直しの依頼・モデルの出力の文を 1 行ずつ書く
 * （誤りの分類の証跡。評価の課題は架空のものだけなので、顧客の情報は入らない）
 */
const provider = ((inner) => {
  const file = values.transcript;
  if (!file) return inner;
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const sectionOf = (text: string, name: string) =>
    text.split(`### ${name}\n`)[1]?.split('\n### ')[0]?.trim() ?? null;
  const record = (req: Parameters<typeof inner.complete>[0], out: Record<string, unknown>) => {
    const users = req.messages.filter((m) => m.role === 'user');
    const last = users.at(-1)?.content ?? '';
    appendFileSync(
      file,
      `${JSON.stringify({
        at: new Date().toISOString(),
        schemaName: req.schemaName,
        instruction: sectionOf(users[0]?.content ?? '', '依頼'),
        scope: sectionOf(users[0]?.content ?? '', '編集対象'),
        repair: last.startsWith('出力に次の問題') ? last : null,
        ...out,
      })}\n`,
    );
  };
  return {
    driver: inner.driver,
    model: inner.model,
    revision: inner.revision,
    simulated: inner.simulated,
    async complete(req: Parameters<typeof inner.complete>[0]) {
      try {
        const r = await inner.complete(req);
        record(req, { text: r.text, usage: r.usage, finishReason: r.finishReason });
        return r;
      } catch (err) {
        record(req, { error: (err as { code?: string }).code ?? String(err) });
        throw err;
      }
    },
  } as typeof inner;
})(getProvider());
// 実推論の評価は入力・出力の単価を明示する（未設定を 0 円として記録しない。手元の配信など無料なら 0。P1-A-002）
const pricing = dispatchPricing(provider.simulated);
if (!pricing) {
  console.error(
    '実推論の評価には AI_PRICE_INPUT_YEN_PER_MTOK と AI_PRICE_OUTPUT_YEN_PER_MTOK を設定してください（無料の推論は 0 を明示）',
  );
  process.exit(2);
}
console.error(
  `評価: ${provider.driver} / ${provider.model}${provider.revision ? ` @ ${provider.revision}` : ''}${provider.simulated ? '（模擬）' : ''}`,
);

const codeSha = (() => {
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
      encoding: 'utf8',
    }).trim();
    return dirty ? `${sha}+dirty` : sha;
  } catch {
    return null;
  }
})();

if (values.suite) {
  const { runSuite, formatSuiteReport, datasetHash } = await import('../src/server/ai/eval/suite');
  const { PIPELINES } = await import('../src/server/ai/eval/pipelines');
  const { resolveSet } = await import('../src/server/ai/eval/suites');
  // heldout は R03 の判定の集合。退役した集合は版の名前で（診断だけ。評価表に「判定に使えない」と書く）
  const set = resolveSet(values.suite);
  if (!set.eligibleForR03)
    console.error(`注意：${set.version} は R03 の判定に使えない（${set.note}）`);
  const pipeline = PIPELINES[values.pipeline!];
  if (!pipeline) throw new Error(`--pipeline は ${Object.keys(PIPELINES).join('|')}`);
  const local =
    !!c.AI_BASE_URL && /^https?:\/\/(localhost|127\.|10\.|192\.168\.|\[::1\])/.test(c.AI_BASE_URL);
  const label =
    (values.label as 'simulated' | 'local-real-model' | 'hosted-real-model' | undefined) ??
    (provider.simulated ? 'simulated' : local ? 'local-real-model' : 'hosted-real-model');
  const docsDir = values['docs-dir'];
  const chosen =
    values.review === 'on' && PIPELINES[`${values.pipeline}+review`]
      ? PIPELINES[`${values.pipeline}+review`]!
      : pipeline;
  const summary = await runSuite({
    provider,
    label,
    pipeline: chosen,
    drafts: set.drafts,
    edits: set.edits,
    dataset: {
      name: set.name,
      version: set.version,
      hash: datasetHash(set.drafts, set.edits),
      eligibleForR03: set.eligibleForR03,
      ...(set.note ? { note: set.note } : {}),
    },
    pricing,
    maxTokens: c.AI_MAX_OUTPUT_TOKENS,
    temperature: c.AI_TEMPERATURE,
    settings: {
      responseFormat: c.AI_RESPONSE_FORMAT,
      timeoutMs: c.AI_TIMEOUT_MS,
      review: values.review,
      requestExtra: c.AI_REQUEST_EXTRA ?? null,
      p1PageConcurrency: c.AI_P1_PAGE_CONCURRENCY,
    },
    codeSha: codeSha ?? undefined,
    repeat: Number(values.repeat) || 1,
    only: values.only?.split(',').map((s) => s.trim()),
    onResult: (r) =>
      console.error(
        `${r.pass ? '合格' : '不合格'} ${r.id}#${r.attempt} ${r.editReadyMs}ms ${r.checks
          .filter((x) => !x.ok)
          .map((x) => `${x.dimension}: ${x.reason}`)
          .join('；')}`,
      ),
    onDocument: docsDir
      ? (r, before, after, trace) => {
          const dir = path.join(docsDir, `${r.id}-${r.attempt}`);
          mkdirSync(dir, { recursive: true });
          writeFileSync(path.join(dir, 'before.json'), JSON.stringify(before, null, 2));
          if (after) writeFileSync(path.join(dir, 'after.json'), JSON.stringify(after, null, 2));
          if (trace) writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(trace, null, 2));
          writeFileSync(path.join(dir, 'result.json'), JSON.stringify(r, null, 2));
        }
      : undefined,
  }).finally(() => chosen.close?.());
  // 見本の撮影（render-samples）が手順・モデル・コードの SHA を対応表に写せるように、文書の隣に条件を置く
  if (docsDir)
    writeFileSync(path.join(docsDir, 'manifest.json'), JSON.stringify(summary.manifest, null, 2));
  const report = formatSuiteReport(summary);
  if (values.out) write(values.out, report);
  else console.log(report);
  if (values.json) write(values.json, JSON.stringify(summary, null, 2));
  const failed = summary.criteria.filter((x) => !x.ok);
  console.error(
    failed.length ? `未達: ${failed.map((x) => x.name).join('、')}` : '初期基準をすべて達成',
  );
  if (values.strict && failed.length) process.exit(1);
} else {
  const { formatReport, runEval } = await import('../src/server/ai/eval/run');
  const summary = await runEval({
    provider,
    pricing,
    maxTokens: c.AI_MAX_OUTPUT_TOKENS,
    temperature: c.AI_TEMPERATURE,
    repeat: Number(values.repeat) || 1,
    only: values.only?.split(',').map((s) => s.trim()),
    onResult: (r) =>
      console.error(
        `${r.pass ? '合格' : '不合格'} ${r.id}#${r.attempt} ${r.latencyMs}ms ${r.reasons.join('；')}`,
      ),
  });
  const report = formatReport(summary, { monthlyBudgetYen: c.AI_MONTHLY_BUDGET_YEN });
  if (values.out) write(values.out, report);
  else console.log(report);
  if (values.json) write(values.json, JSON.stringify(summary, null, 2));
  const failed = summary.criteria.filter((x) => !x.ok);
  console.error(
    failed.length ? `未達: ${failed.map((x) => x.name).join('、')}` : '初期基準をすべて達成',
  );
  if (values.strict && failed.length) process.exit(1);
}
