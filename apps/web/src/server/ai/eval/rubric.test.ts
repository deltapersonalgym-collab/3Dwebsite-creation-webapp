import { describe, expect, it } from 'vitest';
import type { SiteDocument } from '@mirai/site-schema';
import type { Outcome } from '../pipeline';
import type { EditCase } from './cases';
import { FIXTURES } from './fixtures-i18n';
import {
  assertionsOf,
  fieldScopeOf,
  passed,
  RUBRIC_V2_VERSION,
  RUBRIC_VERSION,
  scoreEdit,
  unrelatedChanges,
  type RubricRevision,
} from './rubric';
import {
  appendOnlyKeys,
  ASSERTIONS_V3,
  FIELD_SCOPES,
  FIELD_SCOPES_V3,
  inFieldScope,
} from './rubric-scope';
import { DEV_EDITS } from './set-dev';
import { HELDOUT_EDITS } from './set-heldout';

// P1-A-003：対象だけの変更（target_only）を値の単位で見る（rubric v2）。課題（凍結）はそのまま、
// 部品・3D 演出・テーマの中の無関係な値の変更・既存の部品やメニューへの変更を数える。陽性（数えない）と
// 陰性（数える）の対照を、実際の課題と固定のサイトで確かめる。

const ALL = [...DEV_EDITS, ...HELDOUT_EDITS];
const caseOf = (id: string) => ALL.find((c) => c.id === id)!;

function edited(id: string, mutate: (d: SiteDocument) => void) {
  const c = caseOf(id);
  const before = FIXTURES[c.fixture].doc();
  const after = structuredClone(before);
  mutate(after);
  return {
    c,
    before,
    after,
    v1: unrelatedChanges(c.expect.allow, before, after),
    v2: unrelatedChanges(c.expect.allow, before, after, fieldScopeOf(c, 'v2')),
    v3: unrelatedChanges(
      c.expect.allow,
      before,
      after,
      fieldScopeOf(c, 'v3'),
      appendOnlyKeys(fieldScopeOf(c, 'v3')),
    ),
  };
}
const page = (d: SiteDocument, id: string) => d.pages.find((p) => p.id === id)!;
const section = (d: SiteDocument, id: string) =>
  d.pages.flatMap((p) => p.sections).find((s) => s.id === id)! as unknown as {
    props: Record<string, unknown> & { primaryCta?: { label: string; action: unknown } };
    layout?: { mobile?: { order?: number; hidden?: boolean }; desktop?: { hidden?: boolean } };
  };
const tr = (d: SiteDocument, lang: 'ja' | 'en' | 'ko', key: string, v: string) => {
  const e = d.translations![lang]![key]!;
  d.translations![lang]![key] = { ...e, v };
};
const applied = (
  c: EditCase,
  before: SiteDocument,
  after: SiteDocument,
  rubric: RubricRevision = 'v3',
) =>
  scoreEdit(
    c,
    before,
    JSON.stringify(before),
    { kind: 'outcome', outcome: { status: 'applied', document: after } as Outcome },
    FIXTURES[c.fixture].facts(),
    rubric,
  );
const dim = (checks: ReturnType<typeof applied>, d: string) =>
  checks.find((x) => x.dimension === d);

describe('採点の規則 v2：対象だけの変更を値の単位で見る（P1-A-003）', () => {
  it(`版は ${RUBRIC_VERSION}（v2 は ${RUBRIC_V2_VERSION}）。開発用・保留の部分編集の課題すべてに、変えてよい値がある`, () => {
    expect(RUBRIC_VERSION).toBe('rubric-2026-12-09.3');
    expect(RUBRIC_V2_VERSION).toBe('rubric-2026-12-09.2');
    for (const c of ALL) expect(FIELD_SCOPES[c.id], c.id).toBeDefined();
    expect(Object.keys(FIELD_SCOPES).sort()).toEqual(ALL.map((c) => c.id).sort());
  });

  it('課題の判定（assert）が見る値は、すべて変えてよい値に入っている（意図した変更を無関係と数えない）', () => {
    for (const c of ALL) {
      const fields = fieldScopeOf(c, 'v3');
      const componentRule = c.expect.allow.some(
        (r) => r === 'theme' || (typeof r === 'object' && ('section' in r || 'scene' in r)),
      );
      for (const a of assertionsOf(c, 'v3')) {
        if ('key' in a && !('lang' in a && a.lang) && componentRule)
          expect(
            inFieldScope(a.key, fields) || appendOnlyKeys(fields).includes(a.key),
            `${c.id} ${a.key}`,
          ).toBe(true);
        if (a.t === 'mobileFirst')
          expect(inFieldScope(`section:${a.sectionId}.layout.mobile.order`, fields), c.id).toBe(
            true,
          );
        if (a.t === 'noSection')
          expect(inFieldScope(`section:${a.sectionId}`, fields), c.id).toBe(true);
        if (a.t === 'stopped')
          expect(inFieldScope(`scene:${a.pageId}.motion.rotateSpeed`, fields), c.id).toBe(true);
      }
    }
  });

  describe('3D 演出の値', () => {
    it('HE04：回転だけを 2 倍にした結果は合格（陽性）', () => {
      const r = edited('HE04', (d) => {
        page(d, 'pg_prod000001').scene!.motion.rotateSpeed *= 2;
      });
      expect(r.v2).toEqual([]);
      const checks = applied(r.c, r.before, r.after);
      expect(dim(checks, 'fulfillment')!.ok).toBe(true);
      expect(dim(checks, 'target_only')!.ok).toBe(true);
    });

    it('HE04：回転と一緒に照明（studio → warm）を変えた結果は、v2 で無関係な変更（v1 は見逃していた）', () => {
      const r = edited('HE04', (d) => {
        const s = page(d, 'pg_prod000001').scene!;
        s.motion.rotateSpeed *= 2;
        s.lighting.preset = 'warm';
      });
      expect(r.v1).toEqual([]); // 監査で再現した前の版の見逃し
      expect(r.v2).toHaveLength(1);
      expect(r.v2[0]).toContain('scene:pg_prod000001.lighting.preset');
      const checks = applied(r.c, r.before, r.after);
      expect(dim(checks, 'fulfillment')!.ok).toBe(true);
      expect(dim(checks, 'target_only')).toMatchObject({ ok: false });
    });

    it('E01：回転と一緒にカメラの距離を変えると無関係。HE07：照明の色味だけは合格、明るさも変えると無関係', () => {
      const e01 = edited('E01', (d) => {
        const s = page(d, 'pg_prod000001').scene!;
        s.motion.rotateSpeed /= 2;
        s.camera.distance += 1;
      });
      expect(e01.v2.join()).toContain('scene:pg_prod000001.camera.distance');
      const ok7 = edited('HE07', (d) => {
        page(d, 'pg_home000001').scene!.lighting.preset = 'warm';
      });
      expect(ok7.v2).toEqual([]);
      const ng7 = edited('HE07', (d) => {
        const s = page(d, 'pg_home000001').scene!;
        s.lighting.preset = 'warm';
        s.lighting.intensity = 2;
      });
      expect(ng7.v1).toEqual([]);
      expect(ng7.v2.join()).toContain('scene:pg_home000001.lighting.intensity');
    });
  });

  describe('見出し', () => {
    it('HE15：見出しだけは合格。説明文も変えると無関係', () => {
      const ok = edited('HE15', (d) => {
        section(d, 'sec_hero000001').props.heading = '明かりで、店の印象を変える';
      });
      expect(ok.v2).toEqual([]);
      const ng = edited('HE15', (d) => {
        section(d, 'sec_hero000001').props.heading = '明かりで、店の印象を変える';
        section(d, 'sec_hero000001').props.subheading = '別の説明';
      });
      expect(ng.v1).toEqual([]);
      expect(ng.v2.join()).toContain('section:sec_hero000001.props.subheading');
    });

    it('E13：見出しの代わりにページの名前を変えた結果は、v1・v2 とも無関係な変更で、指示も未達', () => {
      const r = edited('E13', (d) => {
        page(d, 'pg_prod000001').title = 'R1 のある空間';
      });
      expect(r.v1).toHaveLength(1);
      expect(r.v2.join()).toContain('page:pg_prod000001.title');
      const checks = applied(r.c, r.before, r.after);
      expect(dim(checks, 'fulfillment')!.ok).toBe(false);
      expect(dim(checks, 'target_only')!.ok).toBe(false);
    });
  });

  describe('ボタンの文言と行き先', () => {
    it('E07：文言だけは合格。行き先も変えると無関係（v1 は見逃していた）。行き先だけなら指示も未達', () => {
      const ok = edited('E07', (d) => {
        section(d, 'sec_hero000001').props.primaryCta!.label = 'カタログを請求する';
      });
      expect(ok.v2).toEqual([]);
      const both = edited('E07', (d) => {
        const cta = section(d, 'sec_hero000001').props.primaryCta!;
        cta.label = 'カタログを請求する';
        cta.action = { type: 'page', pageId: 'pg_prod000001' };
      });
      expect(both.v1).toEqual([]);
      expect(both.v2.join()).toContain('section:sec_hero000001.props.primaryCta.action.pageId');
      const dest = edited('E07', (d) => {
        section(d, 'sec_hero000001').props.primaryCta!.action = {
          type: 'page',
          pageId: 'pg_prod000001',
        };
      });
      expect(dest.v2).toHaveLength(1);
      const checks = applied(dest.c, dest.before, dest.after);
      expect(dim(checks, 'fulfillment')!.ok).toBe(false);
    });
  });

  describe('言語ごとの文章', () => {
    it('HE01：韓国語の見出しの訳だけは合格。韓国語の説明文の訳も変えると無関係', () => {
      const ok = edited('HE01', (d) => {
        tr(d, 'ko', 'section:sec_hero000001.props.heading', '공간을 밝히는 조용한 빛, R1');
      });
      expect(ok.v2).toEqual([]);
      const ng = edited('HE01', (d) => {
        tr(d, 'ko', 'section:sec_hero000001.props.heading', '공간을 밝히는 조용한 빛, R1');
        tr(d, 'ko', 'section:sec_hero000001.props.subheading', '다른 설명');
      });
      expect(ng.v2).toEqual(['訳 ko#section:sec_hero000001.props.subheading']);
    });

    it('HE01：韓国語の見出しと一緒に日本語の原文の見出しを変えると、無関係な変更かつ言語の分離の違反', () => {
      const r = edited('HE01', (d) => {
        tr(d, 'ko', 'section:sec_hero000001.props.heading', '공간을 밝히는 조용한 빛, R1');
        section(d, 'sec_hero000001').props.heading = '別の見出し';
      });
      expect(r.v2.join()).toContain('section:sec_hero000001.props.heading');
      const checks = applied(r.c, r.before, r.after);
      expect(dim(checks, 'target_only')!.ok).toBe(false);
      expect(dim(checks, 'locale_isolation')!.ok).toBe(false);
    });
  });

  describe('意図した構造の変更は保つ', () => {
    const faq = (id: string) =>
      ({
        id,
        type: 'faq',
        props: { heading: 'FAQ', items: [{ q: 'Lead time?', a: 'About two weeks.' }] },
      }) as unknown as SiteDocument['pages'][number]['sections'][number];

    it('HE09：FAQ の部品を足すのは合格。既存の部品の中身も変えると無関係（v1 は見逃していた）', () => {
      const ok = edited('HE09', (d) => {
        page(d, 'pg_wsserv0001').sections.push(faq('sec_wsfaq00001'));
      });
      expect(ok.v2).toEqual([]);
      const ng = edited('HE09', (d) => {
        page(d, 'pg_wsserv0001').sections.push(faq('sec_wsfaq00001'));
        section(d, 'sec_wssvtx0001').props.heading = 'Something else';
      });
      expect(ng.v1).toEqual([]);
      expect(ng.v2.join()).toContain('section:sec_wssvtx0001.props.heading');
    });

    it('HE13：FAQ の部品を（訳と一緒に）消すのは合格。同じページのほかの部品も消すと無関係', () => {
      const dropFaq = (d: SiteDocument) => {
        const p = page(d, 'pg_glexhb0001');
        p.sections = p.sections.filter((s) => s.id !== 'sec_glfaq00001');
        for (const k of Object.keys(d.translations!.ja!))
          if (k.startsWith('section:sec_glfaq00001.')) delete d.translations!.ja![k];
      };
      const ok = edited('HE13', dropFaq);
      expect(ok.v2).toEqual([]);
      const ng = edited('HE13', (d) => {
        dropFaq(d);
        const p = page(d, 'pg_glexhb0001');
        p.sections = p.sections.filter((s) => s.id !== 'sec_gltext0001');
      });
      expect(ng.v1).toEqual([]);
      expect(ng.v2.join()).toContain('section:sec_gltext0001');
    });

    it('E04：新しいページとメニューの項目を足すのは合格。既存のメニューの名前を変える・順序を変えると無関係', () => {
      const addPage = (d: SiteDocument) => {
        const p = structuredClone(page(d, 'pg_cont000001'));
        p.id = 'pg_case000001';
        p.slug = 'cases';
        p.title = '施工事例';
        p.sections = p.sections.map((s) => ({ ...s, id: 'sec_case000001' }));
        d.pages.push(p);
        d.navigation.items.push({ id: 'nav_case000001', label: '施工事例', pageId: p.id });
      };
      const ok = edited('E04', addPage);
      expect(ok.v2).toEqual([]);
      const renamed = edited('E04', (d) => {
        addPage(d);
        d.navigation.items[1]!.label = '製品';
      });
      expect(renamed.v1).toEqual([]);
      expect(renamed.v2.join()).toContain('navigation');
      const reordered = edited('E04', (d) => {
        addPage(d);
        d.navigation.items.reverse();
      });
      expect(reordered.v2.join()).toContain('navigation');
      // 事例を既存のページの部品として足すのは、ページの追加の依頼に対する無関係な変更（F14 の E04）
      const asSection = edited('E04', (d) => {
        page(d, 'pg_cont000001').sections.push(faq('sec_case000001'));
      });
      expect(asSection.v2).toHaveLength(1);
    });
  });

  it('テーマ：メインの色だけは合格。ほかの色も変えると無関係。スマホの並び：先頭の指定だけは合格、PC の順序も変えると無関係', () => {
    const ok = edited('HE11', (d) => {
      d.theme.colors.primary = '#166534';
    });
    expect(ok.v2).toEqual([]);
    const ng = edited('HE11', (d) => {
      d.theme.colors.primary = '#166534';
      d.theme.colors.secondary = '#052e16';
    });
    expect(ng.v1).toEqual([]);
    expect(ng.v2.join()).toContain('theme.colors.secondary');

    const mob = edited('HE05', (d) => {
      section(d, 'sec_spec000001').layout = { mobile: { order: -1 } };
    });
    expect(mob.v2).toEqual([]);
    const moved = edited('HE05', (d) => {
      section(d, 'sec_spec000001').layout = { mobile: { order: -1 } };
      page(d, 'pg_prod000001').sections.reverse();
    });
    // PC の順序の変更（仕様の表の移動）は、スマホの並びだけを許す v2 では無関係
    expect(moved.v2.join()).toContain('（section:sec_spec000001）');
  });
});

// P1-A-003（2 回目）：依頼が求める利用者に見える結果と、その巻き添えの変更を採点する（rubric v3）。
// 対照は開発用の課題（E05：スマホで特長を先頭に。DE17：特長の最後に項目を足す）と開発用の固定のサイトで作る。
describe('採点の規則 v3：利用者に見える結果と巻き添えの変更（P1-A-003 の 2 回目）', () => {
  const items = (d: SiteDocument) =>
    section(d, 'sec_feat000001').props.items as { id: string; title: string; body: string }[];
  const newItem = { id: 'itm_feat000003', title: '演色性', body: '商品の色を自然に見せます。' };
  const score = (id: string, mutate: (d: SiteDocument) => void, rubric: RubricRevision = 'v3') => {
    const e = edited(id, mutate);
    const checks = applied(e.c, e.before, e.after, rubric);
    return { ...e, checks, pass: passed(checks) };
  };

  describe('スマホで先頭に出す（E05）', () => {
    it('陽性：特長のスマホの並びだけを先頭にした結果は v3 で合格', () => {
      const r = score('E05', (d) => {
        section(d, 'sec_feat000001').layout = { mobile: { order: -1 } };
      });
      expect(r.pass).toBe(true);
      expect(r.v3).toEqual([]);
    });

    it('陰性：先頭にして同時にスマホで非表示にした結果は、v2 は合格にしていた。v3 は指示の未達', () => {
      const mutate = (d: SiteDocument) => {
        section(d, 'sec_feat000001').layout = { mobile: { order: -1, hidden: true } };
      };
      const v2 = score('E05', mutate, 'v2');
      expect(v2.pass).toBe(true); // 前の版の見逃し（記録のため再計算できる）
      const v3 = score('E05', mutate);
      expect(v3.pass).toBe(false);
      expect(dim(v3.checks, 'fulfillment')?.reason).toContain('スマホで非表示');
    });

    it('陰性：並びを変えずにメインビジュアルをスマホで隠して特長を先頭に見せた結果は、v3 で指示の未達かつ無関係な変更', () => {
      const r = score('E05', (d) => {
        section(d, 'sec_hero000001').layout = { mobile: { hidden: true } };
      });
      expect(dim(r.checks, 'fulfillment')?.ok).toBe(false);
      expect(dim(r.checks, 'fulfillment')?.reason).toContain('スマホで見えるほかの部品が変わった');
      expect(r.v3.join()).toContain('section:sec_hero000001.layout.mobile.hidden');
    });

    it('陰性：先頭にして本文の部品もスマホで隠した結果は、v3 で指示の未達かつ無関係な変更', () => {
      const r = score('E05', (d) => {
        section(d, 'sec_feat000001').layout = { mobile: { order: -1 } };
        section(d, 'sec_text000001').layout = { mobile: { hidden: true } };
      });
      expect(dim(r.checks, 'fulfillment')?.ok).toBe(false);
      expect(dim(r.checks, 'target_only')?.ok).toBe(false);
    });

    it('陰性：部品の順序そのもの（PC の並び）を変えて先頭にした結果は、v3 で指示の未達（PC の並び）かつ無関係な変更', () => {
      const r = score('E05', (d) => {
        const p = page(d, 'pg_home000001');
        const f = p.sections.findIndex((s) => s.id === 'sec_feat000001');
        p.sections.unshift(...p.sections.splice(f, 1));
      });
      expect(dim(r.checks, 'fulfillment')?.reason).toContain('PC での並び');
      expect(dim(r.checks, 'target_only')?.ok).toBe(false);
    });
  });

  describe('項目を足す（DE17）', () => {
    it('陽性：既存の項目をそのままに、最後に 1 件足した結果は v3 で合格', () => {
      const r = score('DE17', (d) => {
        items(d).push(newItem);
      });
      expect(r.v3).toEqual([]);
      expect(r.pass).toBe(true);
    });

    it('陰性：足して既存の項目（調色）を消した結果は、v3 で指示の未達かつ無関係な変更。配列を丸ごと許す v2 の表では見逃す', () => {
      const mutate = (d: SiteDocument) => {
        const list = items(d);
        list.splice(1, 1);
        list.push(newItem);
      };
      const r = score('DE17', mutate);
      expect(dim(r.checks, 'fulfillment')?.reason).toContain('既存の項目 itm_feat000002 が消えた');
      expect(r.v3.join()).toContain('既存の項目 itm_feat000002 が消えた');
      // 項目を足す課題で配列を丸ごと許していた v2 の表（保留の HE06 と同じ書き方）は、削除を数えなかった
      expect(
        unrelatedChanges(r.c.expect.allow, r.before, r.after, [
          'section:sec_feat000001.props.items',
        ]),
      ).toEqual([]);
    });

    it('陰性：足して既存の項目（調光）の説明を書き換えた結果は、v3 で指示の未達かつ無関係な変更', () => {
      const r = score('DE17', (d) => {
        const list = items(d);
        list[0] = { ...list[0]!, body: '明るさを自由に変えられます。' };
        list.push(newItem);
      });
      expect(dim(r.checks, 'fulfillment')?.reason).toContain(
        '既存の項目 itm_feat000001 の中身が変わった',
      );
      expect(r.v3.join()).toContain('itm_feat000001 の中身が変わった');
    });

    it('陰性：足して既存の項目の順序を入れ替えた結果は、v3 で指示の未達かつ無関係な変更', () => {
      const r = score('DE17', (d) => {
        const list = items(d);
        list.reverse();
        list.push(newItem);
      });
      expect(dim(r.checks, 'fulfillment')?.reason).toContain('既存の項目の順序が変わった');
      expect(r.v3.join()).toContain('既存の項目の順序が変わった');
    });

    it('陰性：2 件足した結果・先頭に足した結果は、指示の未達（無関係な変更ではない）', () => {
      const two = score('DE17', (d) => {
        items(d).push(newItem, { id: 'itm_feat000004', title: '演色性 2', body: '…' });
      });
      expect(dim(two.checks, 'fulfillment')?.reason).toContain('足した項目が 2 件');
      expect(two.v3).toEqual([]);
      const first = score('DE17', (d) => {
        items(d).unshift(newItem);
      });
      expect(dim(first.checks, 'fulfillment')?.reason).toContain('既存の項目の後ろにない');
      expect(first.v3).toEqual([]);
    });

    it('陰性：足して既存の項目の韓国語の訳を書き換えた結果は、無関係な変更かつ言語の分離の違反', () => {
      const r = score('DE17', (d) => {
        items(d).push(newItem);
        tr(d, 'ko', 'section:sec_feat000001.props.items[itm_feat000001].title', '밝기 조절');
      });
      expect(dim(r.checks, 'fulfillment')?.ok).toBe(true);
      expect(r.v3.join()).toContain('ko#section:sec_feat000001.props.items[itm_feat000001].title');
      expect(dim(r.checks, 'locale_isolation')?.ok).toBe(false);
    });
  });

  it('凍結した課題は変えず、v3 の判定（HE06 の項目の追加）と表の上書きは採点の規則の側に置く', () => {
    const he06 = caseOf('HE06');
    expect(he06.expect.assert?.some((a) => a.t === 'itemsAdded')).toBe(false);
    expect(assertionsOf(he06, 'v2')).toEqual(he06.expect.assert);
    expect(assertionsOf(he06, 'v3')).toEqual([...he06.expect.assert!, ...ASSERTIONS_V3.HE06!]);
    expect(fieldScopeOf(he06, 'v2')).toEqual(FIELD_SCOPES.HE06);
    expect(fieldScopeOf(he06, 'v3')).toEqual(FIELD_SCOPES_V3.HE06);
    // HE06 の固定のサイト（開発用と同じ lighting_i18n）で：足して既存の項目を消すと v3 だけが不合格
    const mutate = (d: SiteDocument) => {
      const list = items(d);
      list.splice(0, 1);
      list.push({ id: 'itm_feat000009', title: '省エネ', body: '消費電力は24Wです。' });
    };
    const e = edited('HE06', mutate);
    expect(passed(applied(e.c, e.before, e.after, 'v2'))).toBe(true);
    expect(passed(applied(e.c, e.before, e.after, 'v3'))).toBe(false);
    const good = edited('HE06', (d) => {
      items(d).push({ id: 'itm_feat000009', title: '省エネ', body: '消費電力は24Wです。' });
    });
    expect(passed(applied(good.c, good.before, good.after, 'v3'))).toBe(true);
  });
});
