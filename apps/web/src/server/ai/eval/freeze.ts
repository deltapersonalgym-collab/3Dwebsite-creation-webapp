import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { FIXTURES } from './fixtures-i18n';
import { RUBRIC_VERSION } from './rubric';
import { FIELD_SCOPE_VERSION } from './rubric-scope';
import { HELDOUT_DRAFTS, HELDOUT_EDITS, HELDOUT_VERSION } from './set-heldout';
import { datasetHash } from './suite';

/** リポジトリの根（apps/web の2つ上） */
export const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../../..');
/**
 * 今の凍結の記録（採点の規則 v2：rubric-2026-12-09.2。P1-A-003）。前の記録（v1、`5d3ebb5`）は
 * FREEZE_V1_FILE にそのまま残す（課題・事業情報・固定のサイトは同じ。freeze.test.ts が確かめる）
 */
export const FREEZE_FILE = path.join(REPO_ROOT, 'docs/evaluations/p1/heldout-freeze-v2.json');
export const FREEZE_V1_FILE = path.join(REPO_ROOT, 'docs/evaluations/p1/heldout-freeze.json');
const PROTOCOL_FILE = path.join(REPO_ROOT, 'docs/evaluations/p1/PROTOCOL.md');
const VISUAL_FILE = path.join(REPO_ROOT, 'docs/evaluations/p1/visual-review.md');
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
  /** v2：課題だけのハッシュ（採点の版を含めない。版を上げても課題が同じことを示す） */
  casesSha256?: string;
  /** v2：変えてよい値の表（rubric-scope.ts）の版とソース */
  fieldScopeVersion?: string;
  fieldScopeSha256?: string;
  counts: { drafts: number; edits: number };
  coverage: Record<string, number>;
}

/** 保留の課題・採点の規則・比較の決まりの現在のハッシュ */
export function currentFreeze(): FreezeRecord {
  const cov: Record<string, number> = {};
  const add = (k: string) => (cov[k] = (cov[k] ?? 0) + 1);
  for (const d of HELDOUT_DRAFTS) {
    add(`draft:${d.lang}`);
    add(`draft:${d.family ?? 'none'}`);
    for (const t of d.tags) add(`draft:${t}`);
  }
  for (const e of HELDOUT_EDITS) {
    add(`edit:${e.contentLocale}`);
    add(`edit:ui_${e.responseLocale}`);
    for (const t of e.tags) add(`edit:${t}`);
  }
  return {
    heldoutVersion: HELDOUT_VERSION,
    rubricVersion: RUBRIC_VERSION,
    datasetSha256: datasetHash(HELDOUT_DRAFTS, HELDOUT_EDITS),
    protocolSha256: sha256(readFileSync(PROTOCOL_FILE)),
    visualSha256: sha256(readFileSync(VISUAL_FILE)),
    rubricSourceSha256: sha256(readFileSync(RUBRIC_FILE)),
    casesSha256: sha256(JSON.stringify({ drafts: HELDOUT_DRAFTS, edits: HELDOUT_EDITS })),
    fieldScopeVersion: FIELD_SCOPE_VERSION,
    fieldScopeSha256: sha256(readFileSync(SCOPE_FILE)),
    fixturesSha256: sha256(
      JSON.stringify(
        Object.entries(FIXTURES)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, fx]) => [k, fx.doc(), fx.facts]),
      ),
    ),
    counts: { drafts: HELDOUT_DRAFTS.length, edits: HELDOUT_EDITS.length },
    coverage: Object.fromEntries(Object.entries(cov).sort()),
  };
}

export function recordedFreeze(): FreezeRecord & {
  frozenAt: string;
  note: string;
  supersedes: { file: string; rubricVersion: string; frozenAtCommit: string };
} {
  return JSON.parse(readFileSync(FREEZE_FILE, 'utf8'));
}

/** 前の凍結の記録（v1。変えない） */
export function recordedFreezeV1(): FreezeRecord & { frozenAt: string; note: string } {
  return JSON.parse(readFileSync(FREEZE_V1_FILE, 'utf8'));
}
