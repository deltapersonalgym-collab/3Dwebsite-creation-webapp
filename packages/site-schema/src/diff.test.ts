import { describe, expect, it } from 'vitest';
import { applyOps, changeLabel, diffDocuments } from './index';
import { lightingMakerFixture } from './fixtures';

describe('diffDocuments', () => {
  it('変更なしなら空', () => {
    expect(diffDocuments(lightingMakerFixture(), lightingMakerFixture())).toEqual([]);
  });

  it('ページ追加・セクション移動・項目変更・シーン変更を区別して日本語で説明する', () => {
    const before = lightingMakerFixture();
    const { document: after } = applyOps(before, [
      {
        op: 'add_page',
        page: { id: 'pg_case000001', slug: 'cases', title: '施工事例', kind: 'case', sections: [] },
      },
      { op: 'move_section', pageId: 'pg_home000001', sectionId: 'sec_cta0000001', toIndex: 0 },
      {
        op: 'update_section',
        pageId: 'pg_home000001',
        sectionId: 'sec_text000001',
        changes: { props: { body: '新しい本文' } },
      },
      { op: 'update_scene', pageId: 'pg_prod000001', changes: { motion: { rotateSpeed: 3 } } },
    ]);
    const changes = diffDocuments(before, after);
    const labels = changes.map((c) => c.label);
    expect(labels).toContain('ページ「施工事例」を追加');
    expect(labels).toContain('行動の呼びかけ「資料請求」を1番目へ移動');
    expect(labels).toContain('本文「私たちについて」の本文を変更');
    expect(labels).toContain('「リングライト R1」の3D演出の回転速度を変更');
    const scene = changes.find((c) => c.scope === 'scene');
    expect(scene).toMatchObject({ path: 'motion.rotateSpeed', before: 6, after: 3 });
  });

  it('未設定だった端末別レイアウトや小見出しも項目名で説明する', () => {
    const before = lightingMakerFixture();
    const { document: after } = applyOps(before, [
      {
        op: 'set_section_layout',
        pageId: 'pg_home000001',
        sectionId: 'sec_text000001',
        device: 'mobile',
        layout: { order: -1 },
      },
      {
        op: 'update_theme',
        changes: { colors: { primary: '#112233' } },
      },
    ]);
    const changes = diffDocuments(before, after);
    expect(changes.map((c) => c.label)).toEqual(
      expect.arrayContaining([
        '本文「私たちについて」のスマホでの並び順を変更',
        'デザインの主色を変更',
      ]),
    );
    expect(changes.find((c) => c.scope === 'section')).toMatchObject({
      path: 'layout.mobile.order',
      before: undefined,
      after: -1,
    });
  });

  it('names the site and its other settings in every language', () => {
    const before = lightingMakerFixture();
    const changes = { name: '光の工房', timezone: 'Asia/Seoul' };
    const { document: after } = applyOps(before, [{ op: 'update_meta', changes }]);
    const labels = (locale: 'en' | 'ko') =>
      diffDocuments(before, after).map((c) => changeLabel(c, locale));
    expect(labels('en').sort()).toEqual(['Changed the site name', 'Changed the site time zone']);
    expect(labels('ko').sort()).toEqual(['사이트 설정의 시간대 변경', '사이트 이름 변경']);
  });
});
