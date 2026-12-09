/**
 * 残した評価の結果（--docs-dir の before.json・after.json・result.json）を、採点の規則の各版（v1・v2・v3）で
 * 採点し直す（P1-A-003）。推論はしない。
 *
 * - 記録した版（manifest.rubric。manifest がなければ v1）で再計算し、記録の採点と一致することを確かめてから、
 *   ほかの版の点を出す（一致しなければ「再計算が記録と違う」で終了コード 1）
 * - 部分編集だけを採点し直す（初稿の採点は v2・v3 で変えていない）
 * - 変更した（applied）結果で after.json がないものは「文書なし」と明記し、採点し直さない（記録の点のまま数えない）
 * - 変更しなかった結果（質問・拒否・失敗）は、対象だけの変更・依頼の結果を見ないので、どの版でも記録のまま
 *
 * 使い方：
 *   pnpm --filter @mirai/web exec tsx scripts/ai-rescore.ts --run <名前>=<docs-dir>[@v2] [--run …] --out rescore.md --json rescore.json
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { SiteDocument } from '@mirai/site-schema';
import type { EditCase } from '../src/server/ai/eval/cases';
import { FIXTURES } from '../src/server/ai/eval/fixtures-i18n';
import {
  RUBRIC_VERSIONS,
  passed,
  scoreEdit,
  type Check,
  type RubricRevision,
} from '../src/server/ai/eval/rubric';
import { FIELD_SCOPE_V2_VERSION, FIELD_SCOPE_VERSION } from '../src/server/ai/eval/rubric-scope';
import { DEV_EDITS } from '../src/server/ai/eval/set-dev';
import { HELDOUT_EDITS } from '../src/server/ai/eval/set-heldout';
import type { Outcome } from '../src/server/ai/pipeline';

const args = process.argv.slice(2);
/** manifest のない実行は、`<名前>=<docs-dir>@v2` のように記録した版を書ける（書かなければ v1） */
const runs: { name: string; dir: string; recorded?: string }[] = [];
let out: string | null = null;
let json: string | null = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--run') {
    const [name, spec] = args[++i]!.split('=');
    const [dir, recorded] = spec!.split('@');
    runs.push({ name: name!, dir: dir!, recorded });
  } else if (args[i] === '--out') out = args[++i]!;
  else if (args[i] === '--json') json = args[++i]!;
}
if (!runs.length) {
  console.error('使い方：--run <名前>=<docs-dir> [--run …] [--out x.md] [--json x.json]');
  process.exit(2);
}

const CASES = new Map<string, EditCase>([...DEV_EDITS, ...HELDOUT_EDITS].map((c) => [c.id, c]));
const REVS: RubricRevision[] = ['v1', 'v2', 'v3'];
const revOf = (name: unknown): RubricRevision | null =>
  (Object.entries(RUBRIC_VERSIONS).find(([, v]) => v === name)?.[0] as RubricRevision) ?? null;
const read = <T>(f: string): T => JSON.parse(readFileSync(f, 'utf8')) as T;
const brief = (checks: Check[]) =>
  checks
    .filter((c) => c.gate && !c.ok)
    .map((c) => c.dimension)
    .join('・') || '—';
const yn = (b: boolean | null) => (b === null ? '—' : b ? '合格' : '不合格');

interface Row {
  id: string;
  status: string;
  /** 記録した採点（記録した版） */
  recordedPass: boolean;
  /** 版ごとの再計算（null は再計算しない：変更しなかった結果・文書なし） */
  pass: Record<RubricRevision, boolean | null>;
  recomputeMatchesRecord: boolean | null;
  v3Failed: string;
  v3Reasons: string | null;
  note: string;
}

const report: {
  rubric: Record<RubricRevision, string> & { fieldScopeV2: string; fieldScopeV3: string };
  runs: {
    name: string;
    dir: string;
    recordedRubric: string;
    manifest: Record<string, unknown> | null;
    rows: Row[];
    summary: {
      edits: number;
      recordedPass: number;
      pass: Record<RubricRevision, number>;
      rescored: number;
      missingDocs: string[];
      recomputeMismatch: string[];
      newlyFailedV3: string[];
    };
  }[];
} = {
  rubric: {
    ...RUBRIC_VERSIONS,
    fieldScopeV2: FIELD_SCOPE_V2_VERSION,
    fieldScopeV3: FIELD_SCOPE_VERSION,
  },
  runs: [],
};

for (const run of runs) {
  const manifestFile = path.join(run.dir, 'manifest.json');
  const manifest = existsSync(manifestFile) ? read<Record<string, unknown>>(manifestFile) : null;
  // manifest のない実行は、指定の版（既定は v1）の時期の記録（その版の再計算で一致を確かめる）
  const recordedRubric =
    (manifest?.rubric as string | undefined) ??
    RUBRIC_VERSIONS[(run.recorded as RubricRevision | undefined) ?? 'v1'];
  const recordedRev = revOf(recordedRubric);
  if (!recordedRev) throw new Error(`${run.name}：知らない採点の版 ${recordedRubric}`);
  const rows: Row[] = [];
  const dirs = readdirSync(run.dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const name of dirs) {
    const id = name.replace(/-\d+$/, '');
    const c = CASES.get(id);
    if (!c) continue; // 初稿（v2・v3 で採点を変えていない）
    const dir = path.join(run.dir, name);
    const r = read<{ status: string; checks: Check[]; pass: boolean }>(
      path.join(dir, 'result.json'),
    );
    const row: Row = {
      id,
      status: r.status,
      recordedPass: r.pass,
      pass: { v1: null, v2: null, v3: null },
      recomputeMatchesRecord: null,
      v3Failed: brief(r.checks),
      v3Reasons: null,
      note: '',
    };
    if (r.status !== 'applied') {
      // 変更しなかった結果：対象だけの変更・依頼の結果を見ないので、どの版も記録のまま
      row.pass = { v1: r.pass, v2: r.pass, v3: r.pass };
      row.note = '変更なし（どの版も同じ）';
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
    const by = Object.fromEntries(
      REVS.map((v) => [v, scoreEdit(c, before, JSON.stringify(before), result, facts, v)]),
    ) as Record<RubricRevision, Check[]>;
    const same = (a: Check[], b: Check[]) =>
      JSON.stringify(a.map((x) => [x.dimension, x.ok])) ===
      JSON.stringify(b.map((x) => [x.dimension, x.ok]));
    for (const v of REVS) row.pass[v] = passed(by[v]);
    row.recomputeMatchesRecord = same(by[recordedRev], r.checks);
    row.v3Failed = brief(by.v3);
    const reasons = by.v3
      .filter(
        (x) => x.gate && !x.ok && (x.dimension === 'target_only' || x.dimension === 'fulfillment'),
      )
      .map((x) => `${x.dimension}: ${x.reason}`);
    row.v3Reasons = reasons.length ? reasons.join('；') : null;
    row.note = row.recomputeMatchesRecord ? '' : `${recordedRev} の再計算が記録と違う`;
    rows.push(row);
  }
  const count = (v: RubricRevision) => rows.filter((r) => r.pass[v] ?? r.recordedPass).length;
  const summary = {
    edits: rows.length,
    recordedPass: rows.filter((r) => r.recordedPass).length,
    pass: { v1: count('v1'), v2: count('v2'), v3: count('v3') },
    rescored: rows.filter((r) => r.pass.v3 !== null && r.status === 'applied').length,
    missingDocs: rows.filter((r) => r.note.startsWith('文書なし')).map((r) => r.id),
    recomputeMismatch: rows.filter((r) => r.recomputeMatchesRecord === false).map((r) => r.id),
    newlyFailedV3: rows.filter((r) => r.recordedPass && r.pass.v3 === false).map((r) => r.id),
  };
  report.runs.push({ name: run.name, dir: run.dir, recordedRubric, manifest, rows, summary });
}

const md: string[] = [
  '# 残した結果の採点のし直し（採点の規則 v1・v2・v3）',
  '',
  `v1：\`${RUBRIC_VERSIONS.v1}\`、v2：\`${RUBRIC_VERSIONS.v2}\`（変えてよい値の表 \`${FIELD_SCOPE_V2_VERSION}\`）、v3：\`${RUBRIC_VERSIONS.v3}\`（表 \`${FIELD_SCOPE_VERSION}\`、利用者に見える結果と巻き添えの変更。P1-A-003 の 2 回目）。推論はしていない。部分編集だけ（初稿の採点は変えていない）。記録した版で再計算して記録と一致することを確かめてから、ほかの版で採点した。点は合格の数（文書なしの結果は記録の点のまま）。`,
  '',
  '| 実行 | コード | 手順 | ラベル | 記録の版 | 部分編集 | 記録 | v1 | v2 | v3 | 採点し直した変更 | v3 で新たに不合格 | 文書なし | 再計算の不一致 |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
];
for (const r of report.runs) {
  const m = r.manifest as {
    codeSha?: string;
    pipeline?: { pipeline?: string };
    label?: string;
  } | null;
  const s = r.summary;
  md.push(
    `| ${r.name} | ${m?.codeSha?.slice(0, 7) ?? '（manifest なし）'} | ${m?.pipeline?.pipeline ?? '—'} | ${m?.label ?? '—'} | ${revOf(r.recordedRubric)} | ${s.edits} | ${s.recordedPass}/${s.edits} | ${s.pass.v1}/${s.edits} | ${s.pass.v2}/${s.edits} | ${s.pass.v3}/${s.edits} | ${s.rescored} | ${s.newlyFailedV3.join('・') || '0'} | ${s.missingDocs.join('・') || '0'} | ${s.recomputeMismatch.join('・') || '0'} |`,
  );
}
for (const r of report.runs) {
  md.push(
    '',
    `## ${r.name}`,
    '',
    '| 課題 | 結果 | 記録 | v1 | v2 | v3 | v3 の不合格の観点 | v3 の依頼の結果・無関係な変更 | 注 |',
  );
  md.push('|---|---|---|---|---|---|---|---|---|');
  for (const x of r.rows)
    md.push(
      `| ${x.id} | ${x.status} | ${yn(x.recordedPass)} | ${yn(x.pass.v1)} | ${yn(x.pass.v2)} | ${yn(x.pass.v3)} | ${x.v3Failed} | ${(x.v3Reasons ?? '—').replace(/\|/g, '／')} | ${x.note || '—'} |`,
    );
}
const text = md.join('\n') + '\n';
if (out) writeFileSync(out, text);
else process.stdout.write(text);
if (json) writeFileSync(json, JSON.stringify(report, null, 2) + '\n');
const bad = report.runs.flatMap((r) => r.summary.recomputeMismatch);
if (bad.length) {
  console.error(`記録した版の再計算が記録と違う：${bad.join('・')}`);
  process.exit(1);
}
