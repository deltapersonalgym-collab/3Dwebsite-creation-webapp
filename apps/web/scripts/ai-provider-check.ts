// 推論サービスの前提の確かめ（P1-D13-2：トークン数の見込み・出力の上限、P1-D13-5：要求の ID）。
//   pnpm exec tsx scripts/ai-provider-check.ts --requests requests.jsonl [--sample 6] [--max-tokens 16] [--out check.md]
// 設定の推論サービス（AI_DRIVER=openai_compatible・AI_BASE_URL・AI_MODEL など）に、scripts/ai-token-bound.ts が書いた
// 実際の要求（P0・P1・言語・段ごとに選ぶ）を出力の上限を小さくして送り、次を確かめる：
// - 推論サービスが報告した入力のトークン数（usage.prompt_tokens）が見込みの上限（UTF-8 のバイト数＋書式の分）以下
// - 出力のトークン数が max_tokens 以下で、上限で止まったら finish_reason が length
// - 要求の ID（x-request-id・本文の id）が返るか
// 有料の推論サービスでは原価が発生する（1 件あたり入力数千トークン・出力 16 トークン）。D-05 の承認の後に使う。
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadEnv } from '../src/server/env-loader';

loadEnv();
const { getProvider } = await import('../src/server/ai');

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    requests: { type: 'string' },
    sample: { type: 'string', default: '6' },
    'max-tokens': { type: 'string', default: '16' },
    out: { type: 'string' },
  },
});
if (!values.requests) {
  console.error('使い方: tsx scripts/ai-provider-check.ts --requests requests.jsonl [--sample 6]');
  process.exit(2);
}
interface Req {
  pipeline: string;
  id: string;
  kind: string;
  lang: string;
  step: string;
  bound: number;
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
}
const rows = readFileSync(values.requests, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as Req);
// 手順・段・言語の組ごとに 1 件ずつ（入力の大きい順）選ぶ
const groups = new Map<string, Req>();
for (const r of [...rows].sort((a, b) => b.bound - a.bound)) {
  const k = `${r.pipeline}|${r.step}|${r.lang}`;
  if (!groups.has(k)) groups.set(k, r);
}
const picked = [...groups.values()].slice(0, Number(values.sample) || 6);
const provider = getProvider();
const maxTokens = Number(values['max-tokens']) || 16;
const out: string[] = [
  `# 推論サービスの前提の確かめ（${provider.driver} / ${provider.model} @ ${provider.revision ?? '—'}）`,
  '',
  `出力の上限 ${maxTokens} トークンで送った。見込み＝UTF-8 のバイト数＋1メッセージ16・全体64。`,
  '',
  '| 要求 | 見込み | 報告の入力 | 入力÷見込み | 報告の出力 | 出力 ≤ 上限 | 終わり方 | 要求の ID | 時間（ms） |',
  '|---|---|---|---|---|---|---|---|---|',
];
let ok = true;
for (const r of picked) {
  const label = `${r.pipeline} ${r.step} ${r.lang}（${r.id}）`;
  try {
    const res = await provider.complete({
      messages: r.messages,
      schemaName: 'check',
      maxTokens,
      temperature: 0,
    });
    const inOk = res.usageConfirmed && res.usage.inputTokens <= r.bound;
    const outOk = res.usageConfirmed && res.usage.outputTokens <= maxTokens;
    ok &&= inOk && outOk;
    out.push(
      `| ${label} | ${r.bound} | ${res.usageConfirmed ? res.usage.inputTokens : '報告なし'} | ${res.usageConfirmed ? (res.usage.inputTokens / r.bound).toFixed(3) : '—'} | ${res.usageConfirmed ? res.usage.outputTokens : '報告なし'} | ${outOk ? 'はい' : 'いいえ'} | ${res.finishReason ?? '—'} | ${res.providerRequestId ? 'あり' : 'なし'} | ${res.latencyMs} |`,
    );
  } catch (err) {
    ok = false;
    out.push(`| ${label} | ${r.bound} | 失敗：${(err as Error).message} | | | | | | |`);
  }
}
out.push('', ok ? '結果：すべて見込みと上限の内' : '結果：前提を外れたもの・失敗がある', '');
if (values.out) writeFileSync(values.out, out.join('\n'));
console.log(out.join('\n'));
process.exit(ok ? 0 : 1);
