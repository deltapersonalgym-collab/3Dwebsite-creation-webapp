import { describe, expect, it } from 'vitest';
import {
  applyOps,
  createSection,
  deepEqual,
  EditError,
  overlappingTargets,
  targetsOverlap,
  type EditOp,
} from './index';
import { lightingMakerFixture } from './fixtures';

const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';

function roundTrip(ops: EditOp[]) {
  const before = lightingMakerFixture();
  const r = applyOps(before, ops);
  const undone = applyOps(r.document, r.inverse);
  expect(deepEqual(undone.document, before)).toBe(true);
  return r;
}

describe('applyOps', () => {
  it('回転速度を半分にする（対象はシーンの1項目だけ）', () => {
    const r = roundTrip([
      { op: 'update_scene', pageId: PROD, changes: { motion: { rotateSpeed: 3 } } },
    ]);
    expect(r.document.pages[1]!.scene!.motion.rotateSpeed).toBe(3);
    expect(r.document.pages[1]!.scene!.motion.autoRotate).toBe(true);
    expect(r.targets).toEqual([`scene:${PROD}#motion.rotateSpeed`]);
  });

  it('モバイルのみ見出しを先頭へ（端末別の並び）', () => {
    const r = roundTrip([
      {
        op: 'set_section_layout',
        pageId: HOME,
        sectionId: 'sec_text000001',
        device: 'mobile',
        layout: { order: -1 },
      },
    ]);
    const s = r.document.pages[0]!.sections[1]!;
    expect(s.layout).toEqual({ mobile: { order: -1 } });
    expect(r.document.pages[0]!.sections.map((x) => x.id)).toEqual(
      lightingMakerFixture().pages[0]!.sections.map((x) => x.id),
    );
  });

  it('重ね要素の位置：PC とスマホを別々に動かし、取り消しで戻る。文字は変えない', () => {
    const OV = 'itm_overlay001';
    const withOverlay = (ops: EditOp[]) => [
      {
        op: 'update_section' as const,
        pageId: HOME,
        sectionId: 'sec_hero000001',
        changes: {
          props: {
            overlays: [{ id: OV, text: '新製品', tone: 'badge', box: { x: 4, y: 6, w: 30 } }],
          },
        },
      },
      ...ops,
    ];
    const r = roundTrip(
      withOverlay([
        {
          op: 'set_overlay_box',
          pageId: HOME,
          sectionId: 'sec_hero000001',
          overlayId: OV,
          device: 'desktop',
          box: { x: 60, y: 10, w: 30 },
        },
        {
          op: 'set_overlay_box',
          pageId: HOME,
          sectionId: 'sec_hero000001',
          overlayId: OV,
          device: 'mobile',
          box: { x: 5, y: 80, w: 50 },
        },
      ]),
    );
    const hero = r.document.pages[0]!.sections[0]!;
    if (hero.type !== 'hero') throw new Error('hero');
    expect(hero.props.overlays![0]).toEqual({
      id: OV,
      text: '新製品',
      tone: 'badge',
      box: { x: 60, y: 10, w: 30 },
      mobileBox: { x: 5, y: 80, w: 50 },
    });
    // 領域の外へはみ出す位置は断る
    expect(() =>
      applyOps(r.document, [
        {
          op: 'set_overlay_box',
          pageId: HOME,
          sectionId: 'sec_hero000001',
          overlayId: OV,
          device: 'desktop',
          box: { x: 80, y: 10, w: 30 },
        },
      ]),
    ).toThrow(EditError);
  });

  it('事例ページを追加し、ナビゲーションに載せる', () => {
    const page = {
      id: 'pg_case000001',
      slug: 'cases',
      title: '施工事例',
      kind: 'case' as const,
      sections: [],
    };
    const r = roundTrip([
      { op: 'add_page', page, index: 1 },
      {
        op: 'set_navigation',
        items: [
          ...lightingMakerFixture().navigation.items,
          { id: 'nav_case000001', label: '施工事例', pageId: 'pg_case000001' },
        ],
      },
    ]);
    expect(r.document.pages.map((p) => p.slug)).toEqual(['', 'cases', 'products/ring-light']);
  });

  it('セクションの追加・移動・削除・部分更新が元に戻せる', () => {
    roundTrip([
      {
        op: 'add_section',
        pageId: HOME,
        section: { ...createSection('faq'), id: 'sec_faq0000001' },
        index: 0,
      },
      { op: 'move_section', pageId: HOME, sectionId: 'sec_cta0000001', toIndex: 0 },
      { op: 'remove_section', pageId: PROD, sectionId: 'sec_spec000001' },
      {
        op: 'update_section',
        pageId: HOME,
        sectionId: 'sec_hero000001',
        changes: { props: { heading: '新しい見出し', eyebrow: '新製品' } },
      },
      {
        op: 'update_section',
        pageId: HOME,
        sectionId: 'sec_hero000001',
        changes: {},
        unset: ['props.subheading'],
      },
      { op: 'update_page', pageId: PROD, changes: { title: 'R1', seo: { description: '説明' } } },
      { op: 'update_theme', changes: { colors: { primary: '#000000' } } },
      {
        op: 'set_scene',
        pageId: HOME,
        scene: { ...lightingMakerFixture().pages[1]!.scene!, id: 'scn_home000001' },
      },
    ]);
  });

  it('brings a link back after it became another kind of link', () => {
    const links = [
      { type: 'page', pageId: PROD },
      { type: 'url', href: 'https://example.com/a' },
      { type: 'section', sectionId: 'sec_cta0000001' },
      { type: 'tel', number: '03-1234-5678' },
      { type: 'email', address: 'info@example.com' },
    ];
    const to = (action: object) =>
      ({
        op: 'update_section',
        pageId: HOME,
        sectionId: 'sec_hero000001',
        changes: { props: { primaryCta: { action } } },
      }) as const;
    for (const from of links)
      for (const next of links) {
        const before = applyOps(lightingMakerFixture(), [to(from)]).document;
        const there = applyOps(before, [to(next)]);
        const back = applyOps(there.document, there.inverse);
        expect(back.document, `${from.type} → ${next.type}`).toEqual(before);
        expect(applyOps(back.document, back.inverse).document).toEqual(there.document);
      }
  });

  it('存在しない要素・変更できない項目・検証に合わない結果は全体を中止する', () => {
    const doc = lightingMakerFixture();
    expect(() =>
      applyOps(doc, [{ op: 'remove_section', pageId: HOME, sectionId: 'sec_none000001' }]),
    ).toThrow(EditError);
    expect(() =>
      applyOps(doc, [
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: 'sec_hero000001',
          changes: { type: 'text' },
        },
      ]),
    ).toThrow(/変更できません/);
    expect(() =>
      applyOps(doc, [{ op: 'update_page', pageId: HOME, changes: { id: 'pg_other000001' } }]),
    ).toThrow(/変更できません/);
    // 製品ページを消すとヒーローのリンク先がなくなる → 検証で拒否
    expect(() => applyOps(doc, [{ op: 'remove_page', pageId: PROD }])).toThrow(
      /検証に合格しませんでした/,
    );
    // 部分適用しない（元の文書は不変）
    expect(deepEqual(doc, lightingMakerFixture())).toBe(true);
  });

  it('不正な形式の操作・プロトタイプ汚染を拒否する', () => {
    const doc = lightingMakerFixture();
    expect(() => applyOps(doc, [{ op: 'drop_database' }])).toThrow(EditError);
    expect(() => applyOps(doc, [])).toThrow(EditError);
    expect(() =>
      applyOps(doc, [
        { op: 'update_theme', changes: JSON.parse('{"__proto__":{"polluted":true}}') },
      ]),
    ).toThrow(EditError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('targetsOverlap', () => {
  it('同一・親子は重なり、別要素・兄弟項目は重ならない', () => {
    expect(targetsOverlap('section:a#props.heading', 'section:a#props.heading')).toBe(true);
    expect(targetsOverlap('section:a#props', 'section:a#props.heading')).toBe(true);
    expect(targetsOverlap('section:a', 'section:a#props.heading')).toBe(true);
    expect(targetsOverlap('section:a#props.heading', 'section:a#props.body')).toBe(false);
    expect(targetsOverlap('section:a#props.heading', 'section:b#props.heading')).toBe(false);
    expect(targetsOverlap('section:a#props.head', 'section:a#props.heading')).toBe(false);
    expect(overlappingTargets(['theme#colors.primary', 'pages'], ['theme#colors'])).toEqual([
      'theme#colors.primary',
    ]);
  });
});
