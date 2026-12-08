// AI品質・費用・待ち時間の評価（R03）。設定済みの推論（AI_DRIVER など）で固定課題を実行し、評価表を出力する。
//   pnpm ai:eval                       … 全課題を1回ずつ
//   pnpm ai:eval --repeat 3            … 各課題を3回（待ち時間の分布を見る）
//   pnpm ai:eval --only D01,E01        … 一部の課題だけ
//   pnpm ai:eval --out ../../docs/evidence/m04/eval.md --json eval.json --strict
// 模擬推論（AI_DRIVER=simulated）の結果は評価表の先頭に「模擬」と明記される。実モデルの評価は D-05 の決定後。
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadEnv } from '../src/server/env-loader';

loadEnv();
const { values } = parseArgs({
  options: {
    repeat: { type: 'string', default: '1' },
    only: { type: 'string' },
    out: { type: 'string' },
    json: { type: 'string' },
    strict: { type: 'boolean', default: false },
  },
});

const { getConfig } = await import('../src/server/config');
const { aiPricing, getProvider } = await import('../src/server/ai');
const { formatReport, runEval } = await import('../src/server/ai/eval/run');

const c = getConfig();
const provider = getProvider();
console.error(
  `評価: ${provider.driver} / ${provider.model}${provider.revision ? ` @ ${provider.revision}` : ''}${provider.simulated ? '（模擬）' : ''}`,
);
const summary = await runEval({
  provider,
  pricing: aiPricing(),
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
const write = (file: string, body: string) => {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  writeFileSync(file, body);
  console.error(`出力: ${file}`);
};
if (values.out) write(values.out, report);
else console.log(report);
if (values.json) write(values.json, JSON.stringify(summary, null, 2));

const failed = summary.criteria.filter((x) => !x.ok);
console.error(
  failed.length ? `未達: ${failed.map((x) => x.name).join('、')}` : '初期基準をすべて達成',
);
if (values.strict && failed.length) process.exit(1);
