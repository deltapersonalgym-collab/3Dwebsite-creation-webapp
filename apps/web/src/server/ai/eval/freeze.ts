import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { FIXTURES } from './fixtures-i18n';
import { RUBRIC_VERSION } from './rubric';
import { FIELD_SCOPE_VERSION } from './rubric-scope';
import { ACCEPTANCE_SUITE, HELDOUT_SUITES, type HeldoutSuite } from './suites';
import { datasetHash } from './suite';

/** リポジトリの根（apps/web の2つ上） */
export const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../../..');
export const EVAL_DOCS_DIR = path.join(REPO_ROOT, 'docs/evaluations/p1');
const PROTOCOL_FILE = path.join(EVAL_DOCS_DIR, 'PROTOCOL.md');
const VISUAL_FILE = path.join(EVAL_DOCS_DIR, 'visual-review.md');
const RUBRIC_FILE = path.join(import.meta.dirname, 'rubric.ts');
const SCOPE_FILE = path.join(import.meta.dirname, 'rubric-scope.ts');

const sha256 = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');

export interface FreezeRecord {
  heldoutVersion: string;
  rubricVersion: string;
  datasetSha256: string;
  protocolSha256: string;
  /** 見た目のレビューの基準（visual-review.md） */
  visualSha256: string;
  /** 採点の規則のソース（rubric.ts）。版を上げずに採点を変えたら凍結の試験が落ちる */
  rubricSourceSha256: string;
  /** 部分編集に使う固定のサイト（文書と事業情報） */
  fixturesSha256: string;
  /** v2 以降：課題だけのハッシュ（採点の版を含めない。版を上げても課題が同じことを示す） */
  casesSha256?: string;
  /** v2 以降：変えてよい値の表（rubric-scope.ts）の版とソース */
  fieldScopeVersion?: string;
  fieldScopeSha256?: string;
  /** heldout-2026-12-10.1 以降：R03 の判定に使えるか・固定のサイトの名前 */
  eligibleForR03?: boolean;
  fixtures?: string[];
  counts: { drafts: number; edits: number };
  coverage: Record<string, number>;
}

/** 凍結の記録のファイル（最後の記録） */
export const freezeFileOf = (suite: HeldoutSuite = ACCEPTANCE_SUITE) =>
  path.join(EVAL_DOCS_DIR, suite.freezeFiles[suite.freezeFiles.length - 1]!);

/**
 * 固定のサイトのハッシュ。legacy は heldout-2026-12-09.1 の記録の計算（事業情報は関数のまま JSON にしたため
 * null になり、ハッシュに含まれていなかった）。heldout-2026-12-10.1 からは事業情報も含める
 */
export function fixturesHash(ids: readonly string[], legacy = false): string {
  return sha256(
    JSON.stringify(
      [...ids]
        .sort((a, b) => a.localeCompare(b))
        .map((k) => {
          const fx = FIXTURES[k as keyof typeof FIXTURES];
          return legacy ? [k, fx.doc(), fx.facts] : [k, fx.doc(), fx.facts()];
        }),
    ),
  );
}

function coverageOf(suite: HeldoutSuite): Record<string, number> {
  const cov: Record<string, number> = {};
  const add = (k: string) => (cov[k] = (cov[k] ?? 0) + 1);
  for (const d of suite.drafts) {
    add(`draft:${d.lang}`);
    add(`draft:${d.family ?? 'none'}`);
    for (const t of d.tags) add(`draft:${t}`);
  }
  for (const e of suite.edits) {
    add(`edit:${e.contentLocale}`);
    add(`edit:ui_${e.responseLocale}`);
    for (const t of e.tags) add(`edit:${t}`);
  }
  return Object.fromEntries(Object.entries(cov).sort());
}

/** 保留の課題・採点の規則・比較の決まりの現在のハッシュ（既定は R03 の判定の集合） */
export function currentFreeze(suite: HeldoutSuite = ACCEPTANCE_SUITE): FreezeRecord {
  const legacy = suite.status === 'retired';
  return {
    heldoutVersion: suite.version,
    rubricVersion: RUBRIC_VERSION,
    datasetSha256: datasetHash(suite.drafts, suite.edits),
    protocolSha256: sha256(readFileSync(PROTOCOL_FILE)),
    visualSha256: sha256(readFileSync(VISUAL_FILE)),
    rubricSourceSha256: sha256(readFileSync(RUBRIC_FILE)),
    casesSha256: sha256(JSON.stringify({ drafts: suite.drafts, edits: suite.edits })),
    fieldScopeVersion: FIELD_SCOPE_VERSION,
    fieldScopeSha256: sha256(readFileSync(SCOPE_FILE)),
    fixturesSha256: fixturesHash(suite.fixtures, legacy),
    ...(legacy ? {} : { eligibleForR03: suite.eligibleForR03, fixtures: [...suite.fixtures] }),
    counts: { drafts: suite.drafts.length, edits: suite.edits.length },
    coverage: coverageOf(suite),
  };
}

export type RecordedFreeze = FreezeRecord & {
  frozenAt: string;
  note: string;
  supersedes?: Record<string, unknown>;
};

export function recordedFreeze(file: string = freezeFileOf()): RecordedFreeze {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** 退役した保留の課題の凍結の記録（古い順。変えない） */
export function retiredFreezes(): { suite: HeldoutSuite; file: string; record: RecordedFreeze }[] {
  return HELDOUT_SUITES.filter((s) => s.status === 'retired').flatMap((suite) =>
    suite.freezeFiles.map((f) => {
      const file = path.join(EVAL_DOCS_DIR, f);
      return { suite, file, record: recordedFreeze(file) };
    }),
  );
}
