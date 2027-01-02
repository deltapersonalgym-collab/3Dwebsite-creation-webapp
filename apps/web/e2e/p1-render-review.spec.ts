/**
 * P1 の描画の確認と修正（AI_RENDER_REVIEW）を、実際の描画で確かめる（scripts/p1-render-check.ts を別のプロセスで動かす。
 * Playwright の試験の実行器は JSX を独自に変換するため）。公開ページと同じ描画をブラウザで PC・スマホの大きさに開き、
 * 見出し・主ボタンの折り返しを見つけ、その部品のその項目だけを直し、描き直して欠陥がなくなった候補を残す。
 */
import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

test.skip(
  ({ browserName }) => test.info().project.name !== 'desktop' || browserName !== 'chromium',
  'Chromium を別のプロセスで起動し、PC・スマホの大きさを自分で指定する',
);

test('長い見出し・折り返す主ボタンを見つけ、その項目だけを直して欠陥をなくす', async () => {
  test.setTimeout(120_000);
  const out = execFileSync('pnpm', ['exec', 'tsx', 'scripts/p1-render-check.ts'], {
    encoding: 'utf8',
    timeout: 110_000,
  });
  const r = JSON.parse(out.trim().split('\n').at(-1)!) as {
    clean: unknown[];
    initial: { kind: string; viewport: string; sectionId?: string }[];
    final: unknown[];
    rounds: { kept: boolean; repaired: string[]; failed: string[] }[];
    requests: string[];
    calls: number;
    replayed: boolean;
    othersUnchanged: boolean;
  };
  // 元のサイトには欠陥がない
  expect(r.clean).toEqual([]);
  // 長い見出し・主ボタンの文の折り返しを、スマホの大きさで見つける（見出しの部品だけ）
  expect(r.initial.map((i) => `${i.kind}:${i.viewport}`)).toEqual(
    expect.arrayContaining(['heading_lines:mobile', 'cta_wrap:mobile']),
  );
  expect(r.initial.every((i) => i.sectionId === 'sec_hero000001')).toBe(true);
  // 見出しと主ボタンの文を、それぞれ 1 回の推論で直し、描き直して欠陥がなくなった候補を残す
  expect([...r.requests].sort()).toEqual(['cta', 'heading']);
  expect(r.rounds).toHaveLength(1);
  expect(r.rounds[0]!.kept).toBe(true);
  expect(r.final).toEqual([]);
  expect(r.calls).toBe(6);
  // 元の文書からの操作で再現でき、ほかの部品・ほかのページは変わらない
  expect(r.replayed).toBe(true);
  expect(r.othersUnchanged).toBe(true);
});
