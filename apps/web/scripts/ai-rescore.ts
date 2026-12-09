/**
 * 残した評価の結果（--docs-dir の before.json・after.json・result.json）を、採点の規則の前の版（v1）と今の版（v2）で
 * 採点し直す（P1-A-003）。推論はしない。
 *
 * - v1 の再計算が記録した採点と一致することを確かめてから、v2 の点を出す（一致しなければ「再計算が記録と違う」）
 * - 部分編集だけを採点し直す（初稿の採点は v2 で変えていない）
 * - 変更した（applied）結果で after.json がないものは「文書なし」と明記し、採点し直さない（記録の点のまま数えない）
 * - 変更しなかった結果（質問・拒否・失敗）は、対象だけの変更を見ないので v1 と v2 で同じ
 *
 * 使い方：
 *   pnpm --filter @mirai/web exec tsx scripts/ai-rescore.ts --run <名前>=<docs-dir> [--run …] --out rescore.md --json rescore.json
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { SiteDocument } from '@mirai/site-schema';
import type { EditCase } from '../src/server/ai/eval/cases';
import { FIXTURES } from '../src/server/ai/eval/fixtures-i18n';
import {
  RUBRIC_V1_VERSION,
  RUBRIC_VERSION,
  passed,
  scoreEdit,
  type Check,
} from '../src/server/ai/eval/rubric';
import { FIELD_SCOPE_VERSION } from '../src/server/ai/eval/rubric-scope';
import { DEV_EDITS } from '../src/server/ai/eval/set-dev';
import { HELDOUT_EDITS } from '../src/server/ai/eval/set-heldout';
import type { Outcome } from '../src/server/ai/pipeline';

const args = process.argv.slice(2);
const runs: { name: string; dir: string }[] = [];
let out: string | null = null;
let json: string | null = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--run') {
    const [name, dir] = args[++i]!.split('=');
    runs.push({ name: name!, dir: dir! });
  } else if (args[i] === '--out') out = args[++i]!;
  else if (args[i] === '--json') json = args[++i]!;
}
if (!runs.length) {
  console.error('使い方：--run <名前>=<docs-dir> [--run …] [--out x.md] [--json x.json]');
  process.exit(2);
}

const CASES = new Map<string, EditCase>([...DEV_EDITS, ...HELDOUT_EDITS].map((c) => [c.id, c]));
const read = <T>(f: string): T => JSON.parse(readFileSync(f, 'utf8')) as T;
const brief = (checks: Check[]) =>
  checks
    .filter((c) => c.gate && !c.ok)
    .map((c) => c.dimension)
    .join('・') || '—';

interface Row {
  id: string;
  status: string;
  /** 記録した採点（v1） */
  recordedPass: boolean;
  /** v1 の再計算（null は再計算しない：変更しなかった結果・文書なし） */
  v1Pass: boolean | null;
  v1MatchesRecord: boolean | null;
  v2Pass: boolean | null;
  v2Failed: string;
  unrelatedV2: string | null;
  note: string;
}

const report: {
  rubric: { v1: string; v2: string; fieldScope: string };
  runs: {
    name: string;
    dir: string;
    manifest: Record<string, unknown> | null;
    rows: Row[];
    summary: {
      edits: number;
      recordedPass: number;
      v2Pass: number;
      rescored: number;
      missingDocs: string[];
      v1Mismatch: string[];
      newlyFailed: string[];
    };
  }[];
} = {
  rubric: { v1: RUBRIC_V1_VERSION, v2: RUBRIC_VERSION, fieldScope: FIELD_SCOPE_VERSION },
  runs: [],
};

for (const run of runs) {
  const manifestFile = path.join(run.dir, 'manifest.json');
  const manifest = existsSync(manifestFile) ? read<Record<string, unknown>>(manifestFile) : null;
  const rows: Row[] = [];
  const dirs = readdirSync(run.dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const name of dirs) {
    const id = name.replace(/-\d+$/, '');
    const c = CASES.get(id);
    if (!c) continue; // 初稿（v2 で採点を変えていない）
    const dir = path.join(run.dir, name);
    const r = read<{ status: string; checks: Check[]; pass: boolean }>(
      path.join(dir, 'result.json'),
    );
    const row: Row = {
      id,
      status: r.status,
      recordedPass: r.pass,
      v1Pass: null,
      v1MatchesRecord: null,
      v2Pass: null,
      v2Failed: brief(r.checks),
      unrelatedV2: null,
      note: '',
    };
    if (r.status !== 'applied') {
      // 変更しなかった結果：対象だけの変更を見ないので v1・v2 とも記録のまま
      row.v2Pass = r.pass;
      row.note = '変更なし（v1・v2 同じ）';
      rows.push(row);
      continue;
    }
    const afterFile = path.join(dir, 'after.json');
    const beforeFile = path.join(dir, 'before.json');
    if (!existsSync(afterFile) || !existsSync(beforeFile)) {
      row.note = '文書なし（採点し直せない）';
      rows.push(row);
      continue;
    }
    const before = read<SiteDocument>(beforeFile);
    const after = read<SiteDocument>(afterFile);
    const facts = FIXTURES[c.fixture].facts();
    const result = {
      kind: 'outcome' as const,
      outcome: { status: 'applied', document: after } as Outcome,
    };
    const v1 = scoreEdit(c, before, JSON.stringify(before), result, facts, 'v1');
    const v2 = scoreEdit(c, before, JSON.stringify(before), result, facts, 'v2');
    const same = (a: Check[], b: Check[]) =>
      JSON.stringify(a.map((x) => [x.dimension, x.ok])) ===
      JSON.stringify(b.map((x) => [x.dimension, x.ok]));
    row.v1Pass = passed(v1);
    row.v1MatchesRecord = same(v1, r.checks);
    row.v2Pass = passed(v2);
    row.v2Failed = brief(v2);
    row.unrelatedV2 = v2.find((x) => x.dimension === 'target_only' && !x.ok)?.reason ?? null;
    row.note = row.v1MatchesRecord ? '' : 'v1 の再計算が記録と違う';
    rows.push(row);
  }
  const summary = {
    edits: rows.length,
    recordedPass: rows.filter((r) => r.recordedPass).length,
    v2Pass: rows.filter((r) => r.v2Pass ?? r.recordedPass).length,
    rescored: rows.filter((r) => r.v2Pass !== null && r.status === 'applied').length,
    missingDocs: rows.filter((r) => r.note.startsWith('文書なし')).map((r) => r.id),
    v1Mismatch: rows.filter((r) => r.v1MatchesRecord === false).map((r) => r.id),
    newlyFailed: rows.filter((r) => r.recordedPass && r.v2Pass === false).map((r) => r.id),
  };
  report.runs.push({ name: run.name, dir: run.dir, manifest, rows, summary });
}

const md: string[] = [
  '# 残した結果の採点のし直し（採点の規則 v1 → v2）',
  '',
  `v1：\`${RUBRIC_V1_VERSION}\`（記録した採点）、v2：\`${RUBRIC_VERSION}\`（変えてよい値の表 \`${FIELD_SCOPE_VERSION}\`）。推論はしていない。部分編集だけ（初稿の採点は v2 で変えていない）。`,
  '',
  '| 実行 | コード | 手順 | ラベル | 部分編集 | 記録（v1） | v2 | 採点し直した変更 | v2 で新たに不合格 | 文書なし | v1 の再計算の不一致 |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
];
for (const r of report.runs) {
  const m = r.manifest as {
    codeSha?: string;
    pipeline?: { pipeline?: string };
    label?: string;
  } | null;
  const s = r.summary;
  md.push(
    `| ${r.name} | ${m?.codeSha?.slice(0, 7) ?? '（manifest なし）'} | ${m?.pipeline?.pipeline ?? '—'} | ${m?.label ?? '—'} | ${s.edits} | ${s.recordedPass}/${s.edits} | ${s.v2Pass}/${s.edits} | ${s.rescored} | ${s.newlyFailed.join('・') || '0'} | ${s.missingDocs.join('・') || '0'} | ${s.v1Mismatch.join('・') || '0'} |`,
  );
}
for (const r of report.runs) {
  md.push(
    '',
    `## ${r.name}`,
    '',
    '| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |',
  );
  md.push('|---|---|---|---|---|---|---|---|');
  const yn = (b: boolean | null) => (b === null ? '—' : b ? '合格' : '不合格');
  for (const x of r.rows)
    md.push(
      `| ${x.id} | ${x.status} | ${yn(x.recordedPass)} | ${yn(x.v1Pass)} | ${yn(x.v2Pass)} | ${x.v2Failed} | ${(x.unrelatedV2 ?? '—').replace(/\|/g, '／')} | ${x.note || '—'} |`,
    );
}
const text = md.join('\n') + '\n';
if (out) writeFileSync(out, text);
else process.stdout.write(text);
if (json) writeFileSync(json, JSON.stringify(report, null, 2) + '\n');
const bad = report.runs.flatMap((r) => r.summary.v1Mismatch);
if (bad.length) {
  console.error(`v1 の再計算が記録と違う：${bad.join('・')}`);
  process.exit(1);
}
