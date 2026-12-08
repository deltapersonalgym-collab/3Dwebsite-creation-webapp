import { describe, expect, it } from 'vitest';
import { lightingMakerFixture } from './fixtures';
import {
  applyOps,
  checkTranslation,
  diffDocuments,
  langPath,
  localizeDocument,
  sourceHash,
  translatableFields,
  translationEntriesFromEdit,
  translationStates,
  validateDocument,
  type SiteDocument,
} from './index';

const withKo = (): SiteDocument => {
  const d = lightingMakerFixture();
  d.meta.languages = [{ lang: 'ko', publish: false }];
  return d;
};

describe('多言語（v3）', () => {
  it('訳す項目は安定IDのキーで並び、原文の値を持つ', () => {
    const doc = withKo();
    const fields = translatableFields(doc);
    const hero = doc.pages[0]!.sections[0]!;
    expect(fields.find((f) => f.key === `section:${hero.id}.props.heading`)?.value).toBe(
      (hero.props as { heading: string }).heading,
    );
    expect(fields.every((f) => !/\[\d+\]/.test(f.key))).toBe(true);
  });

  it('訳を当てた文書：訳のある項目だけを置き換え、原文・3D・構造は変えない', () => {
    const doc = withKo();
    const hero = doc.pages[0]!.sections[0]!;
    const key = `section:${hero.id}.props.heading`;
    const src = (hero.props as { heading: string }).heading;
    const { document: d2 } = applyOps(doc, [
      {
        op: 'set_translations',
        lang: 'ko',
        entries: { [key]: { v: '빛을 형태로', s: 'approved', h: sourceHash(src) } },
      },
    ]);
    const ko = localizeDocument(d2, 'ko');
    expect((ko.pages[0]!.sections[0]!.props as { heading: string }).heading).toBe('빛을 형태로');
    expect((d2.pages[0]!.sections[0]!.props as { heading: string }).heading).toBe(src);
    expect(ko.pages[0]!.scene).toEqual(d2.pages[0]!.scene);
    expect(localizeDocument(d2, 'ja')).toBe(d2);
  });

  it('原文が変わると承認済みの訳を残したまま「更新の候補」（stale）になる', () => {
    const doc = withKo();
    const hero = doc.pages[0]!.sections[0]!;
    const key = `section:${hero.id}.props.heading`;
    const src = (hero.props as { heading: string }).heading;
    const { document: d2 } = applyOps(doc, [
      {
        op: 'set_translations',
        lang: 'ko',
        entries: { [key]: { v: '빛', s: 'approved', h: sourceHash(src) } },
      },
    ]);
    expect(translationStates(d2, 'ko').find((s) => s.key === key)?.state).toBe('approved');
    const { document: d3 } = applyOps(d2, [
      {
        op: 'update_section',
        pageId: doc.pages[0]!.id,
        sectionId: hero.id,
        changes: { props: { heading: '新しい見出し' } },
      },
    ]);
    const st = translationStates(d3, 'ko').find((s) => s.key === key)!;
    expect(st.state).toBe('stale');
    expect(st.entry?.v).toBe('빛');
    expect(
      (localizeDocument(d3, 'ko').pages[0]!.sections[0]!.props as { heading: string }).heading,
    ).toBe('빛');
  });

  it('訳の変更は取り消せ、差分は言語ごとに1件', () => {
    const doc = withKo();
    const key = `page:${doc.pages[0]!.id}.title`;
    const r = applyOps(doc, [
      { op: 'set_translations', lang: 'ko', entries: { [key]: { v: '홈', s: 'draft', h: 'x' } } },
    ]);
    expect(diffDocuments(doc, r.document)).toEqual([
      expect.objectContaining({ scope: 'translation', lang: 'ko', count: 1 }),
    ]);
    const back = applyOps(r.document, r.inverse).document;
    expect(back.translations).toBeUndefined();
  });

  it('翻訳版の編集から訳の項目を作り、構造の変更は外として返す', () => {
    const doc = withKo();
    const before = localizeDocument(doc, 'ko');
    const after = structuredClone(before);
    (after.pages[0]!.sections[0]!.props as { heading: string }).heading = '한국어 제목';
    const r = translationEntriesFromEdit(doc, 'ko', before, after, 'approved');
    expect(Object.keys(r.entries)).toEqual([
      `section:${doc.pages[0]!.sections[0]!.id}.props.heading`,
    ]);
    expect(r.outside).toEqual([]);
    const moved = structuredClone(before);
    moved.pages[0]!.sections.reverse();
    expect(translationEntriesFromEdit(doc, 'ko', before, moved, 'approved').outside).toEqual([
      'structure',
    ]);
  });

  it('訳の検査：数・型番の欠落と追加、用語の扱い', () => {
    const doc = withKo();
    doc.glossary = [{ id: 'gl_0001', term: 'リングライト R1', mode: 'keep' }];
    const hero = doc.pages[0]!.sections[0]!;
    (hero.props as { heading: string }).heading = 'リングライト R1 は直径45cm';
    const key = `section:${hero.id}.props.heading`;
    expect(checkTranslation(doc, 'ko', key, '리ング라이트 R1은 지름 45cm')).toEqual([
      expect.objectContaining({ kind: 'glossary_keep' }),
    ]);
    expect(checkTranslation(doc, 'ko', key, 'リングライト R1 지름 45cm')).toEqual([]);
    expect(
      checkTranslation(doc, 'ko', key, 'リングライト R1 지름 50cm, 3만원').map((i) => i.kind),
    ).toEqual(['figure_missing', 'figure_added', 'figure_added']);
  });

  it('言語の URL：既定の言語は接頭辞なし、追加の言語は /<lang>/、ページの URL とぶつかれば検証で拒否', () => {
    const doc = withKo();
    expect(langPath(doc, 'ja', '')).toBe('');
    expect(langPath(doc, 'ko', '')).toBe('ko');
    expect(langPath(doc, 'ko', 'r1')).toBe('ko/r1');
    const bad = withKo();
    bad.pages[1]!.slug = 'ko';
    expect(validateDocument(bad).ok).toBe(false);
    const dupLang = withKo();
    dupLang.meta.languages = [{ lang: 'ja', publish: true }];
    expect(validateDocument(dupLang).ok).toBe(false);
  });
});
