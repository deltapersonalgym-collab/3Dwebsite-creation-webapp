// 推論1回の最悪の原価の見込み（worstCaseCallMicroYen）の前提の確かめ（P1-D13-2）に使う要求を書き出す。
//   pnpm exec tsx scripts/ai-token-bound.ts --out requests.jsonl [--suite dev|heldout|all]
// 評価の課題（初稿・部分編集）を P0・P1 の手順で模擬の推論に流し、推論に送るはずの要求（メッセージ・maxTokens）と、
// 見込みの入力トークン数の上限（UTF-8 のバイト数＋1メッセージ16・全体64）を1行ずつ書く。
// 推論サービスのトークナイザーでの実際の数は scripts/token-bound.py（pip の tokenizers）で数えて比べる。
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createStarterDocument, migrateDocument } from '@mirai/site-schema';
import type { CompletionRequest, InferenceProvider } from '../src/server/ai/provider';
import { loadEnv } from '../src/server/env-loader';

// 評価の手順は設定（P1 のページの並行の数）を読むので、ai-eval.ts と同じく環境を読んでから取り込む
loadEnv();
const { DEV_DRAFTS, DEV_EDITS } = await import('../src/server/ai/eval/set-dev');
const { HELDOUT_DRAFTS, HELDOUT_EDITS } = await import('../src/server/ai/eval/set-heldout');
const { FIXTURES } = await import('../src/server/ai/eval/fixtures-i18n');
const { PIPELINES } = await import('../src/server/ai/eval/pipelines');
const { SimulatedProvider } = await import('../src/server/ai/simulated');

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { out: { type: 'string' }, suite: { type: 'string', default: 'all' } },
});
if (!values.out) {
  console.error(
    '使い方: tsx scripts/ai-token-bound.ts --out requests.jsonl [--suite dev|heldout|all]',
  );
  process.exit(2);
}

/** budget.ts の見込みと同じ：入力のトークン数 ≤ UTF-8 のバイト数 ＋ 1メッセージ16 ＋ 全体64 */
const bound = (req: CompletionRequest) =>
  req.messages.reduce((n, m) => n + Buffer.byteLength(m.content, 'utf8') + 16, 64);

const lines: string[] = [];
const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 1000 });
const recorder = (tag: Record<string, string>): InferenceProvider => ({
  driver: sim.driver,
  model: sim.model,
  revision: sim.revision,
  simulated: true,
  async complete(req) {
    const system = req.messages[0]?.content ?? '';
    const step = (/^【([^】]+)】/.exec(system)?.[1] ?? 'P0').replace(/^P1:/, '');
    lines.push(
      JSON.stringify({
        ...tag,
        step,
        bound: bound(req),
        maxTokens: req.maxTokens,
        bytes: req.messages.reduce((n, m) => n + Buffer.byteLength(m.content, 'utf8'), 0),
        messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      }),
    );
    return sim.complete(req);
  },
});

const pick = <T>(dev: T[], heldout: T[]) =>
  values.suite === 'dev' ? dev : values.suite === 'heldout' ? heldout : [...dev, ...heldout];
for (const pipelineId of ['p0', 'p1'] as const) {
  const pipeline = PIPELINES[pipelineId]!;
  for (const c of pick(DEV_DRAFTS, HELDOUT_DRAFTS)) {
    await pipeline
      .draft({
        provider: recorder({ pipeline: pipelineId, id: c.id, kind: 'draft', lang: c.lang }),
        facts: c.facts,
        assets: c.assets,
        doc: createStarterDocument({ name: 'New site', lang: c.lang }),
        brief: c.brief,
        contentLocale: c.lang,
        responseLocale: c.responseLocale,
        maxTokens: 2048,
        temperature: 0.2,
      })
      .catch(() => undefined);
  }
  for (const e of pick(DEV_EDITS, HELDOUT_EDITS)) {
    const fx = FIXTURES[e.fixture];
    const doc = migrateDocument(fx.doc()).document;
    await pipeline
      .edit({
        provider: recorder({ pipeline: pipelineId, id: e.id, kind: 'edit', lang: e.contentLocale }),
        facts: fx.facts(),
        doc,
        instruction: e.instruction,
        scope: e.scope,
        allowedPaths: e.allowedPaths ?? null,
        responseLocale: e.responseLocale,
        contentLocale: e.contentLocale,
        maxTokens: 2048,
        temperature: 0.2,
      })
      .catch(() => undefined);
  }
}
writeFileSync(values.out, `${lines.join('\n')}\n`);
console.error(`${lines.length} 件の要求を書きました: ${values.out}`);
