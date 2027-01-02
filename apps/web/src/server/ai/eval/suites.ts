import type { DraftCase, EditCase, FixtureId } from './cases';
import { DEV_DRAFTS, DEV_EDITS, DEV_VERSION } from './set-dev';
import { HELDOUT_DRAFTS, HELDOUT_EDITS, HELDOUT_VERSION } from './set-heldout';
import { HELDOUT2_DRAFTS, HELDOUT2_EDITS, HELDOUT2_VERSION } from './set-heldout-2';

/**
 * 保留の課題の集合の一覧（P1 の評価の決まり：docs/evaluations/p1/PROTOCOL.md 2 節）。
 * - acceptance：R03 の判定に使う集合（ちょうど 1 つ）。`pnpm ai:eval --suite heldout` はこの集合を使う
 * - retired：結果を見て実装を直したため判定に使えない集合。診断のために同じ課題で再現できるよう残す
 *   （`pnpm ai:eval --suite <版>`。評価表と manifest に「R03 の判定に使えない」と書く）
 */
export interface HeldoutSuite {
  version: string;
  status: 'acceptance' | 'retired';
  eligibleForR03: boolean;
  drafts: DraftCase[];
  edits: EditCase[];
  /** 部分編集の固定のサイト（凍結のハッシュに含める） */
  fixtures: FixtureId[];
  /** 凍結の記録（docs/evaluations/p1/ の中。古い順） */
  freezeFiles: string[];
  note: string;
}

export const RETIRED_HELDOUT_NOTE =
  '退役（R03 の判定に使えない）：最後の候補 6e8148a の保留の部分編集の測定（記録 47fb640、12/16）で英語のページの追加の誤検出（F22、HE03）を見つけて c81e680 で直したため、比較の決まり（PROTOCOL.md 2 節）により判定に使えない。それ以前にも P1 の 2 回の実行（1b27d68・7865d24）で結果を見ている。診断のために同じ課題・固定のサイトで再現できるよう残す。12/16 は 6e8148a のコードの測定で、後のコードの結果ではない';

export const HELDOUT_SUITES: readonly HeldoutSuite[] = [
  {
    version: HELDOUT2_VERSION,
    status: 'acceptance',
    eligibleForR03: true,
    drafts: HELDOUT2_DRAFTS,
    edits: HELDOUT2_EDITS,
    fixtures: ['h2_exhibit_en', 'h2_explainer_ja', 'h2_product_ko'],
    freezeFiles: [`${HELDOUT2_VERSION}.freeze.json`],
    note: 'R03 の判定に使う保留の課題（heldout-2026-12-09.1 の作り直し）。候補の評価の前に、課題・事業情報・固定のサイト・判定・採点の規則・比較の決まりをハッシュで凍結した。実装の試験・プロンプト・調整に使わない',
  },
  {
    version: HELDOUT_VERSION,
    status: 'retired',
    eligibleForR03: false,
    drafts: HELDOUT_DRAFTS,
    edits: HELDOUT_EDITS,
    fixtures: ['gallery_ko', 'lighting_i18n', 'workshop_en'],
    freezeFiles: ['heldout-freeze.json', 'heldout-freeze-v2.json'],
    note: RETIRED_HELDOUT_NOTE,
  },
];

/** R03 の判定に使う保留の課題 */
export const ACCEPTANCE_SUITE: HeldoutSuite = HELDOUT_SUITES.find(
  (s) => s.status === 'acceptance',
)!;

export interface ResolvedSet {
  /** dev・heldout（判定の集合）・または保留の版の名前 */
  name: string;
  version: string;
  drafts: DraftCase[];
  edits: EditCase[];
  /** R03 の判定に使えるか（開発用と退役した保留は false） */
  eligibleForR03: boolean;
  note?: string;
}

/** `--suite` の値を課題の集合にする（dev・heldout・保留の版） */
export function resolveSet(name: string): ResolvedSet {
  if (name === 'dev')
    return {
      name,
      version: DEV_VERSION,
      drafts: DEV_DRAFTS,
      edits: DEV_EDITS,
      eligibleForR03: false,
      note: '開発用の課題（調整に使う。R03 の判定に使わない）',
    };
  const suite =
    name === 'heldout' ? ACCEPTANCE_SUITE : HELDOUT_SUITES.find((s) => s.version === name);
  if (!suite)
    throw new Error(
      `--suite は dev|heldout|${HELDOUT_SUITES.map((s) => s.version).join('|')}（${name}）`,
    );
  return {
    name: suite.status === 'acceptance' ? 'heldout' : suite.version,
    version: suite.version,
    drafts: suite.drafts,
    edits: suite.edits,
    eligibleForR03: suite.eligibleForR03,
    note: suite.note,
  };
}

/** すべての部分編集の課題（開発用・保留のすべての集合。採点し直しの道具・表の網羅の試験に使う） */
export const ALL_EDIT_CASES: EditCase[] = [...DEV_EDITS, ...HELDOUT_SUITES.flatMap((s) => s.edits)];
