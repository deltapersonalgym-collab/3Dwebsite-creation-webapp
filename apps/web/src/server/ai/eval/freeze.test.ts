import { describe, expect, it } from 'vitest';
import { validateDocument } from '@mirai/site-schema';
import { FIXTURES } from './fixtures-i18n';
import { currentFreeze, recordedFreeze, recordedFreezeV1 } from './freeze';
import { RUBRIC_V1_VERSION, RUBRIC_V2_VERSION, RUBRIC_VERSION } from './rubric';
import { datasetHash } from './suite';
import { HELDOUT_DRAFTS, HELDOUT_EDITS } from './set-heldout';
import { DEV_DRAFTS, DEV_EDITS } from './set-dev';

describe('P1 の評価課題（凍結）', () => {
  it('保留の課題・事業情報・固定のサイト・比較の決まりが凍結の記録（採点の規則 v2）と一致する', () => {
    const now = currentFreeze();
    const rec = recordedFreeze();
    // 採点の規則は v3 に上げた（P1-A-003 の 2 回目）。v2 の記録は採点の版とソースのハッシュを残し、v2 の判定は
    // scoreEdit(…, 'v2') で再計算できる（rubric.test.ts）。課題・固定のサイト・決まりは記録のまま
    expect(rec.rubricVersion).toBe(RUBRIC_V2_VERSION);
    expect(datasetHash(HELDOUT_DRAFTS, HELDOUT_EDITS, RUBRIC_V2_VERSION)).toBe(rec.datasetSha256);
    expect(now.casesSha256).toBe(rec.casesSha256);
    expect(now.fixturesSha256).toBe(rec.fixturesSha256);
    expect(now.protocolSha256).toBe(rec.protocolSha256);
    expect(now.visualSha256).toBe(rec.visualSha256);
    expect(now.counts).toEqual(rec.counts);
    expect(now.coverage).toEqual(rec.coverage);
  });

  it('採点の規則を v2 に上げても、保留の課題・事業情報・固定のサイトは v1 の凍結のまま（P1-A-003）', () => {
    const v1 = recordedFreezeV1();
    const now = currentFreeze();
    expect(v1.rubricVersion).toBe(RUBRIC_V1_VERSION);
    expect(now.rubricVersion).toBe(RUBRIC_VERSION);
    expect(RUBRIC_VERSION).not.toBe(RUBRIC_V1_VERSION);
    // v1 のハッシュは採点の版の名前を含む：同じ名前で今の課題から計算すると一致する＝課題は変わっていない
    expect(datasetHash(HELDOUT_DRAFTS, HELDOUT_EDITS, RUBRIC_V1_VERSION)).toBe(v1.datasetSha256);
    expect(now.fixturesSha256).toBe(v1.fixturesSha256);
    expect(now.visualSha256).toBe(v1.visualSha256);
    expect(now.counts).toEqual(v1.counts);
    expect(now.coverage).toEqual(v1.coverage);
    expect(recordedFreeze().supersedes).toMatchObject({
      file: 'heldout-freeze.json',
      rubricVersion: RUBRIC_V1_VERSION,
    });
  });

  it('R03 の最低条件：保留の初稿 10 件以上・部分編集 10 件以上、3言語・3系統・素材なし・事実の不足・言語の編集を含む', () => {
    expect(HELDOUT_DRAFTS.length).toBeGreaterThanOrEqual(10);
    expect(HELDOUT_EDITS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(HELDOUT_DRAFTS.map((d) => d.lang))).toEqual(new Set(['ja', 'en', 'ko']));
    expect(new Set(HELDOUT_DRAFTS.map((d) => d.family).filter(Boolean))).toEqual(
      new Set(['product_turntable', 'scroll_explainer', 'spatial_exhibit']),
    );
    const tags = new Set(HELDOUT_DRAFTS.flatMap((d) => d.tags));
    for (const t of ['missing_assets', 'incomplete_facts', 'cross_lang_brief', 'unverified_claims'])
      expect(tags.has(t)).toBe(true);
    expect(new Set(HELDOUT_EDITS.map((e) => e.contentLocale))).toEqual(new Set(['ja', 'en', 'ko']));
    expect(HELDOUT_EDITS.some((e) => e.tags.includes('ja_ui_ko_content'))).toBe(true);
  });

  it('保留と開発用の課題の ID・依頼文が重ならない', () => {
    const ids = new Set([...DEV_DRAFTS, ...DEV_EDITS].map((c) => c.id));
    for (const c of [...HELDOUT_DRAFTS, ...HELDOUT_EDITS]) expect(ids.has(c.id)).toBe(false);
    const texts = new Set([
      ...DEV_DRAFTS.map((c) => c.brief),
      ...DEV_EDITS.map((c) => c.instruction),
    ]);
    for (const c of HELDOUT_DRAFTS) expect(texts.has(c.brief)).toBe(false);
    for (const c of HELDOUT_EDITS) expect(texts.has(c.instruction)).toBe(false);
  });

  it('多言語の固定のサイトは設計スキーマに合い、訳はすべて確認済みで原文の目印つき', () => {
    for (const fx of Object.values(FIXTURES)) {
      const doc = fx.doc();
      expect(validateDocument(doc).ok).toBe(true);
      expect(Object.keys(doc.translations ?? {}).length).toBeGreaterThan(0);
    }
  });
});
