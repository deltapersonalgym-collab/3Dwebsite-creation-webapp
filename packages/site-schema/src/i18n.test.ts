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

describe('訳の書き込みの検証（VX-A-001）', () => {
  const HERO = 'sec_hero000001';
  const SCENE = 'pg_prod000001'; // 3D の設定のキーはページの ID
  const put = (doc: SiteDocument, lang: string, key: string, v: unknown) =>
    applyOps(doc, [
      { op: 'set_translations', lang, entries: { [key]: { v, s: 'approved', h: 'x' } } },
    ]);
  const problemOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      const err = e as { name: string; code: string; details?: { problem?: string } };
      expect(err.name).toBe('EditError');
      return err.details?.problem ?? err.code;
    }
    throw new Error('拒否されませんでした');
  };

  it('プロトタイプの名前（__proto__・constructor・prototype）は、どこにあっても断り、汚染しない', () => {
    const doc = withKo();
    for (const key of [
      `section:${HERO}.props.__proto__.polluted`,
      `section:${HERO}.constructor.prototype.polluted`,
      `section:${HERO}.props.heading.constructor`,
      `page:pg_home000001.prototype`,
      `scene:${SCENE}.__proto__`,
    ])
      expect(problemOf(() => put(doc, 'ko', key, 'x'))).toMatch(/^(unsafe|invalid)$/);
    // JSON から来た own property の __proto__ も入口で断る
    const raw = JSON.parse(
      `[{"op":"set_translations","lang":"ko","entries":{"__proto__":{"v":"x","s":"approved","h":"x"}}}]`,
    );
    expect(problemOf(() => applyOps(doc, raw))).toBe('invalid');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('存在しない要素・訳せない項目（リンク先・URL・3D の型・素材）は断る', () => {
    const doc = withKo();
    expect(problemOf(() => put(doc, 'ko', 'section:sec_nope000001.props.heading', 'x'))).toBe(
      'not_found',
    );
    expect(problemOf(() => put(doc, 'ko', `section:${HERO}.props.nothere`, 'x'))).toBe('not_found');
    for (const key of [
      `section:${HERO}.props.primaryCta.action.pageId`,
      `section:${HERO}.type`,
      'page:pg_prod000001.slug',
      'page:pg_prod000001.kind',
      `scene:${SCENE}.preset`,
      `scene:${SCENE}.display.desktop`,
    ])
      expect([key, problemOf(() => put(doc, 'ko', key, 'pg_home000001'))]).toEqual([
        key,
        'not_translatable',
      ]);
    // 訳として渡しても、訳を当てた文書の構造は変わらない
    expect(localizeDocument(doc, 'ko').pages[1]!.slug).toBe('products/ring-light');
  });

  it('型の違う値・既定の言語・追加していない言語・書式の違うキーは断る', () => {
    const doc = withKo();
    const key = `section:${HERO}.props.heading`;
    expect(problemOf(() => put(doc, 'ko', key, 42))).toBe('type');
    expect(problemOf(() => put(doc, 'ko', key, ['a']))).toBe('type');
    expect(problemOf(() => put(doc, 'ko', `scene:${SCENE}.camera.fov`, '35'))).toBe('type');
    expect(problemOf(() => put(doc, 'ja', key, '見出し'))).toBe('default_lang');
    expect(problemOf(() => put(doc, 'en', key, 'Heading'))).toBe('unknown_lang');
    expect(problemOf(() => put(doc, 'ko', `section:${HERO}..props`, 'x'))).toMatch(
      /^(format|invalid)$/,
    );
  });

  it('言語ごとの 3D の設定は許された項目だけ、値は設計データの検証に合格すること', () => {
    const doc = withKo();
    const ok = put(doc, 'ko', `scene:${SCENE}.lighting.intensity`, 0.8).document;
    expect(localizeDocument(ok, 'ko').pages[1]!.scene!.lighting.intensity).toBe(0.8);
    // 文字列どうしでも、選べない値は訳を当てた文書の検証で断る
    expect(problemOf(() => put(doc, 'ko', `scene:${SCENE}.lighting.preset`, 'disco'))).toBe(
      'invalid',
    );
    // 文字数の上限も同じ
    expect(
      problemOf(() => put(doc, 'ko', `section:${HERO}.props.heading`, 'あ'.repeat(5000))),
    ).toBe('invalid');
  });

  it('1件でも不正なら、同じ編集の他の操作ごと適用しない（元の文書は変わらない）', () => {
    const doc = withKo();
    const before = structuredClone(doc);
    expect(
      problemOf(() =>
        applyOps(doc, [
          {
            op: 'update_section',
            pageId: 'pg_home000001',
            sectionId: HERO,
            changes: { props: { heading: '変更' } },
          },
          {
            op: 'set_translations',
            lang: 'ko',
            entries: {
              [`section:${HERO}.props.heading`]: { v: '제목', s: 'approved', h: 'x' },
              'page:pg_prod000001.slug': { v: 'evil', s: 'approved', h: 'x' },
            },
          },
        ]),
      ),
    ).toBe('not_translatable');
    expect(doc).toEqual(before);
  });

  it('既存の（検証の前に保存された）不正な訳は読み込めて、公開版には当たらず、削除できる', () => {
    const doc = withKo();
    doc.translations = {
      ko: {
        'page:pg_prod000001.slug': { v: 'evil', s: 'approved', h: 'x' },
        [`section:${HERO}.props.primaryCta.action.pageId`]: {
          v: 'pg_home000001',
          s: 'approved',
          h: 'x',
        },
        [`section:${HERO}.props.heading`]: { v: '제목', s: 'approved', h: 'x' },
      },
    };
    expect(validateDocument(doc).ok).toBe(true);
    const ko = localizeDocument(doc, 'ko');
    expect(ko.pages[1]!.slug).toBe('products/ring-light');
    expect(
      (ko.pages[0]!.sections[0]!.props as { primaryCta: { action: { pageId: string } } }).primaryCta
        .action.pageId,
    ).toBe('pg_prod000001');
    expect((ko.pages[0]!.sections[0]!.props as { heading: string }).heading).toBe('제목');
    const cleaned = applyOps(doc, [
      { op: 'set_translations', lang: 'ko', entries: { 'page:pg_prod000001.slug': null } },
    ]).document;
    expect(cleaned.translations!.ko!['page:pg_prod000001.slug']).toBeUndefined();
  });
  it('翻訳版の編集の構造の比較はキーの順序に依らない（P1 の評価で見つけた。手で作った文書でも文章だけの変更を構造の変更としない）', () => {
    const doc = withKo();
    // ページの項目の順序を入れ替えた文書（保存の形式や手で作った文書で起こる）
    const reordered = {
      ...doc,
      pages: doc.pages.map((p) => {
        const { sections, ...rest } = p;
        return { sections, ...rest };
      }),
    } as SiteDocument;
    const before = localizeDocument(reordered, 'ko');
    const hero = doc.pages[0]!.sections[0]!;
    const after = applyOps(before, [
      {
        op: 'update_section',
        pageId: doc.pages[0]!.id,
        sectionId: hero.id,
        changes: { props: { heading: '새 제목' } },
      },
    ]).document;
    const r = translationEntriesFromEdit(reordered, 'ko', before, after, 'approved');
    expect(r.outside).toEqual([]);
    expect(r.entries[`section:${hero.id}.props.heading`]?.v).toBe('새 제목');
  });
});
