// 推論ごとの原価の記録（押さえ・精算）の負荷の計測（P1-D13-6）。
//   pnpm exec tsx scripts/ai-ledger-latency.ts [--n 200]
// 計測用の組織・サイト・AI の実行を作り（DATABASE_URL の DB。開発・試験の DB で使う）、本番と同じ記録
// （dbCallLedger の hold：実行の行のロック・合計の確認・挿入、settleCall：精算と実行の原価の更新）を n 回くり返し、
// 1 回ごとの時間の p50・p95 を出す。推論の時間（手元の実モデル・推論サービス）と並べて記録する。
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { loadEnv } from '../src/server/env-loader';

loadEnv();
const { getConfig } = await import('../src/server/config');
const { createDb } = await import('../src/server/db/client');
const { createOwner } = await import('../test/factories');
const { createSite, getDraft } = await import('../src/server/services/sites');
const { requestAiRun } = await import('../src/server/services/ai');
const { dbCallLedger } = await import('../src/server/services/ai-metering');

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { n: { type: 'string', default: '200' } },
});
const n = Math.max(10, Number(values.n) || 200);
const state = createDb(getConfig().DATABASE_URL, 2);
try {
  const o = await createOwner(state.db, { orgName: '記録の負荷の計測' });
  const { site } = await createSite(o.ctx, { name: '計測' });
  const d = await getDraft(o.ctx, site.id);
  const { run } = await requestAiRun(o.ctx, site.id, {
    kind: 'edit',
    instruction: '見出しを短く',
    requestId: `req_bench_${Date.now()}`,
    baseRevisionId: d.revision.id,
  });
  const ledger = dbCallLedger(state.db, { id: run.id, orgId: o.ctx.orgId }, 1, null, '');
  const hold: number[] = [];
  const settle: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    const id = await ledger.hold(10_000, { inputYenPerMTok: 1000, outputYenPerMTok: 1000 });
    const t1 = performance.now();
    await ledger.settle(id, {
      kind: 'confirmed',
      costMicroYen: 4_000,
      inputTokens: 3_000,
      outputTokens: 400,
    });
    const t2 = performance.now();
    hold.push(t1 - t0);
    settle.push(t2 - t1);
  }
  const p = (xs: number[], q: number) =>
    [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(q * xs.length) - 1)]!;
  const f = (x: number) => x.toFixed(2);
  console.log(
    JSON.stringify(
      {
        n,
        holdMs: { p50: f(p(hold, 0.5)), p95: f(p(hold, 0.95)), max: f(Math.max(...hold)) },
        settleMs: { p50: f(p(settle, 0.5)), p95: f(p(settle, 0.95)), max: f(Math.max(...settle)) },
        note: '同じ実行に n 件の記録が増えるほど hold の合計の確認が重くなる（最後の方が最悪に近い）',
      },
      null,
      2,
    ),
  );
} finally {
  await state.pool.end();
}
