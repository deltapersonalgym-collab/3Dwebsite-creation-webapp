// P1 の見本の撮影と表示の自動検査（docs/evaluations/p1/visual-review.md）。
//   pnpm ai:render-samples --docs-dir <評価の出力> [--docs-dir <別の手順の出力> …] --out <dir>
//     [--only D01,E05] [--video] [--seed 1] [--no-shots]
// `pnpm ai:eval --suite … --docs-dir <dir>` が書いた文書（課題ごとの before.json・after.json・result.json）を、公開ページと
// 同じ描画（renderPublishedPage と公開用の 3D 実行部品）で PC（1440×900）とスマホ（390×844）の大きさに描いて撮る。
// 見本のファイル名は課題 ID と手順を隠した番号（S001…）にし、対応表（key.json）を別に書く（盲検）。
// 初稿：最初の画面（PC・スマホ）とスマホの全体。--video で 7 秒の録画（待つ → スクロール）。
// 部分編集：変わった部品の位置で、編集の前と後の同じ画面の対。
// 自動の検査（見出し・ボタンの折り返し、最初の画面の主ボタン、横のはみ出し、3D の描画面、主ボタンの文字のコントラスト、
// 動きと「動きを減らす」設定で止まるか）は audit.json に書く（補助の証拠。見た目の合否は人のレビュー）。
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { defaultLang, diffDocuments, type SiteDocument, type SiteLang } from '@mirai/site-schema';
import { BrowserRenderer } from '../src/server/ai/p1/browser-reviewer';
import type { RenderIssue } from '../src/server/ai/p1/render-review';
import { DEV_DRAFTS, DEV_EDITS } from '../src/server/ai/eval/set-dev';
import { HELDOUT_DRAFTS, HELDOUT_EDITS } from '../src/server/ai/eval/set-heldout';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    'docs-dir': { type: 'string', multiple: true },
    out: { type: 'string' },
    only: { type: 'string' },
    video: { type: 'boolean', default: false },
    seed: { type: 'string', default: '1' },
    'no-shots': { type: 'boolean', default: false },
    runtime: { type: 'string', default: 'dist/site-runtime' },
  },
});
const dirs = values['docs-dir'] ?? [];
if (!dirs.length || !values.out) {
  console.error('使い方: pnpm ai:render-samples --docs-dir <dir> [--docs-dir <dir>] --out <dir>');
  process.exit(2);
}
const out = path.resolve(values.out);
const samplesDir = path.join(out, 'samples');
mkdirSync(samplesDir, { recursive: true });
const only = values.only?.split(',').map((s) => s.trim());

const cases = new Map<string, { kind: 'draft' | 'edit'; text: string; facts: unknown[] }>();
for (const d of [...DEV_DRAFTS, ...HELDOUT_DRAFTS])
  cases.set(d.id, { kind: 'draft', text: d.brief, facts: d.facts });
for (const e of [...DEV_EDITS, ...HELDOUT_EDITS])
  cases.set(e.id, { kind: 'edit', text: e.instruction, facts: [] });

interface Item {
  label: string;
  dir: string;
  id: string;
  attempt: number;
  result: {
    kind: 'draft' | 'edit';
    lang: SiteLang;
    family?: string | null;
    pass: boolean;
    status: string;
  };
  manifest: Record<string, unknown> | null;
}

const items: Item[] = [];
for (const d of dirs) {
  const abs = path.resolve(d);
  const label = path.basename(abs);
  // 評価が文書の隣に書いた条件（手順・モデル・コードの SHA）を対応表に写す
  const mf = path.join(abs, 'manifest.json');
  const manifest = existsSync(mf)
    ? (JSON.parse(readFileSync(mf, 'utf8')) as Record<string, unknown>)
    : null;
  for (const name of readdirSync(abs).sort()) {
    const m = /^(.+)-(\d+)$/.exec(name);
    if (!m || !existsSync(path.join(abs, name, 'result.json'))) continue;
    if (only && !only.includes(m[1]!)) continue;
    items.push({
      label,
      dir: path.join(abs, name),
      id: m[1]!,
      attempt: Number(m[2]),
      result: JSON.parse(readFileSync(path.join(abs, name, 'result.json'), 'utf8')),
      manifest,
    });
  }
}

// 盲検の番号：種の決まった乱数で並べ替える（同じ入力なら同じ番号）
let seed = Number(values.seed) || 1;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
const order = items
  .map((it) => ({ it, k: rand() }))
  .sort((a, b) => a.k - b.k)
  .map((x) => x.it);

const read = (p: string) =>
  existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as SiteDocument) : null;

const r = new BrowserRenderer(values.runtime);
await r.start();
const key: Record<string, unknown>[] = [];
const audit: Record<string, unknown>[] = [];
const sheet: string[] = [];
const shot = (n: string) => path.join(samplesDir, n);
const JPEG = { type: 'jpeg' as const, quality: 72 };

/** 動き：普通の設定で 1 秒あけた 2 枚が違うか、「動きを減らす」設定で同じか（3D の描画面だけ） */
async function motionCheck(url: string) {
  const res: { moving: boolean | null; stillWhenReduced: boolean | null } = {
    moving: null,
    stillWhenReduced: null,
  };
  for (const reduced of [false, true]) {
    const c2 = await r.context('desktop', { reducedMotion: reduced });
    try {
      const p = await r.open(c2, url);
      const canvas = await p.$('.site-scene canvas');
      if (!canvas) continue;
      await p.waitForTimeout(1200);
      const a = await canvas.screenshot();
      await p.waitForTimeout(1000);
      const b = await canvas.screenshot();
      if (reduced) res.stillWhenReduced = a.equals(b);
      else res.moving = !a.equals(b);
    } finally {
      await c2.close();
    }
  }
  return res;
}

let n = 0;
for (const it of order) {
  const no = `S${String(++n).padStart(3, '0')}`;
  const before = read(path.join(it.dir, 'before.json'));
  const after = read(path.join(it.dir, 'after.json'));
  const c = cases.get(it.id);
  key.push({
    sample: no,
    label: it.label,
    id: it.id,
    attempt: it.attempt,
    kind: it.result.kind,
    lang: it.result.lang,
    family: it.result.family ?? null,
    status: it.result.status,
    pass: it.result.pass,
    pipeline: (it.manifest?.pipeline as { id?: string } | undefined)?.id ?? null,
    model: it.manifest?.model ?? null,
    codeSha: it.manifest?.codeSha ?? null,
  });
  const files: string[] = [];
  const entry: Record<string, unknown> = { sample: no, kind: it.result.kind };
  if (!after) {
    entry.error = `文書なし（${it.result.status}）`;
    audit.push(entry);
    sheet.push(
      `| ${no} | ${it.result.kind} | ${it.result.lang} | （文書が変わらなかった：${it.result.status}） | — | |`,
    );
    console.error(no, it.label, it.id, 'no document');
    continue;
  }
  const lang: SiteLang = it.result.kind === 'edit' ? it.result.lang : defaultLang(after);
  let issues: RenderIssue[] = [];
  try {
    issues = await r.review(after, lang);
  } catch (err) {
    entry.error = `描画に失敗: ${(err as Error).message}`;
  }
  entry.issues = issues;
  if (it.result.kind === 'draft') {
    const urls = r.load(after, lang);
    const home = [...urls.values()][0]!;
    if (!values['no-shots']) {
      for (const vp of ['desktop', 'mobile'] as const) {
        const ctx = await r.context(vp);
        const p = await r.open(ctx, home);
        await p.waitForTimeout(600);
        await p.screenshot({ path: shot(`${no}-${vp}.jpg`), ...JPEG });
        files.push(`${no}-${vp}.jpg`);
        if (vp === 'mobile') {
          await p.screenshot({ path: shot(`${no}-mobile-full.jpg`), fullPage: true, ...JPEG });
          files.push(`${no}-mobile-full.jpg`);
        }
        await ctx.close();
      }
    }
    entry.motion = after.pages[0]?.scene ? await motionCheck(home) : null;
    if (values.video && after.pages[0]?.scene) {
      const vdir = path.join(out, 'video-tmp');
      const ctx = await r.context('desktop', { video: vdir });
      const p = await r.open(ctx, home);
      await p.waitForTimeout(1500);
      for (let i = 0; i < 20; i++) {
        await p.mouse.wheel(0, 120);
        await p.waitForTimeout(250);
      }
      await p.waitForTimeout(500);
      const video = p.video();
      await ctx.close();
      if (video) {
        renameSync(await video.path(), shot(`${no}-motion.webm`));
        files.push(`${no}-motion.webm`);
      }
    }
  } else if (before && !values['no-shots']) {
    // 変わった部品の位置で、前と後を同じ画面で撮る（変わっていなければ最初のページ）
    const changes = diffDocuments(before, after);
    const target = changes.find((x) => x.sectionId)?.sectionId ?? null;
    const pageId =
      after.pages.find((p) => p.sections.some((s) => s.id === target))?.id ?? after.pages[0]!.id;
    for (const [tag, doc] of [
      ['before', before],
      ['after', after],
    ] as const) {
      const urls = r.load(doc, lang);
      const url = urls.get(pageId) ?? [...urls.values()][0]!;
      for (const vp of ['desktop', 'mobile'] as const) {
        const ctx = await r.context(vp);
        const p = await r.open(ctx, url);
        if (target)
          await p
            .locator(`[id="${target}"]`)
            .scrollIntoViewIfNeeded()
            .catch(() => undefined);
        await p.waitForTimeout(400);
        await p.screenshot({ path: shot(`${no}-${tag}-${vp}.jpg`), ...JPEG });
        files.push(`${no}-${tag}-${vp}.jpg`);
        await ctx.close();
      }
    }
    entry.changedSection = target ? 'yes' : 'no';
  }
  entry.files = files;
  audit.push(entry);
  const auto = issues.length
    ? issues.map((i) => `${i.kind}(${i.viewport}:${i.measured}/${i.limit})`).join(', ')
    : 'なし';
  sheet.push(
    `| ${no} | ${it.result.kind} | ${lang} | ${(c?.text ?? '').replace(/\|/g, '／').replace(/\n/g, ' ').slice(0, 160)} | ${auto} | ${files.map((f) => `[${f.replace(`${no}-`, '')}](samples/${f})`).join(' ')} |`,
  );
  console.error(no, it.label, it.id, `issues=${issues.length}`);
}
await r.close();

// 手順（docs-dir）ごとの自動の検査の集計（盲検ではない。key.json と同じく別に見る）
const byLabel: Record<
  string,
  { drafts: number; withIssues: number; issues: Record<string, number> }
> = {};
for (const k of key) {
  const a = audit.find((x) => x.sample === k.sample)!;
  if (k.kind !== 'draft') continue;
  const s = (byLabel[k.label as string] ??= { drafts: 0, withIssues: 0, issues: {} });
  s.drafts++;
  const list = (a.issues as RenderIssue[] | undefined) ?? [];
  if (list.length) s.withIssues++;
  for (const i of list) s.issues[i.kind] = (s.issues[i.kind] ?? 0) + 1;
}

writeFileSync(path.join(out, 'key.json'), JSON.stringify(key, null, 2));
writeFileSync(
  path.join(out, 'audit.json'),
  JSON.stringify({ samples: audit, summary: byLabel }, null, 2),
);
writeFileSync(
  path.join(out, 'sheet.md'),
  [
    '# 見本のレビュー表（盲検）',
    '',
    '依頼文と事業情報だけを見て、[visual-review.md](../../../evaluations/p1/visual-review.md) の 8 観点を 2／1／0 で付ける。',
    '手順・モデルは key.json（レビューの後に開く）。自動の検査は補助の証拠。',
    '',
    '| 見本 | 種類 | 言語 | 依頼 | 自動の検査 | 画面 |',
    '|---|---|---|---|---|---|',
    ...sheet,
    '',
  ].join('\n'),
);
console.log(JSON.stringify(byLabel, null, 2));
