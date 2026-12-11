import { describe, expect, it } from 'vitest';
import {
  createScene,
  createStarterDocument,
  CURRENT_SCHEMA_VERSION,
  defaultLang,
  readAt,
  siteLangs,
  sourceHash,
  translatableFields,
  validateDocument,
  type Section,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import type { Outcome } from '../pipeline';
import type { Assertion, DraftCase, EditCase, Family } from './cases';
import { HELDOUT2_FIXTURES, type Heldout2FixtureId } from './fixtures-heldout-2';
import {
  checkAssertion,
  passed,
  readValue,
  scoreDraft,
  scoreEdit,
  type Check,
  type Dimension,
  type RunResult,
} from './rubric';
import { APPEND_ONLY, appendOnlyKeys, FIELD_SCOPES } from './rubric-scope';
import { HELDOUT2_DRAFTS, HELDOUT2_EDITS, HELDOUT2_VERSION } from './set-heldout-2';

// 保留の課題 heldout-2026-12-10.1 の構造と判定の妥当性。課題の文・固定のサイト・判定が正しく書けていること
// （ID が実在する・判定が読む値が編集の前にある・正しい編集は合格し、巻き添えの変更は不合格になる）を、
// 手で書いた正しい結果（陽性）と、正しい結果に巻き添えの変更を 1 つ足した結果（陰性）で確かめる。
// 実装（プロンプト・推論の手順・模擬の規則）は使わない。

type Doc = SiteDocument;
const FIXTURE_IDS = Object.keys(HELDOUT2_FIXTURES) as Heldout2FixtureId[];
const fx = (c: EditCase) => HELDOUT2_FIXTURES[c.fixture as Heldout2FixtureId];
const caseOf = (id: string) => {
  const c = HELDOUT2_EDITS.find((x) => x.id === id);
  if (!c) throw new Error(`課題 ${id} がない`);
  return c;
};

// ---------------------------------------------------------------------------
// 文書の小道具
// ---------------------------------------------------------------------------

interface LooseSection {
  id: string;
  type: string;
  props: Record<string, unknown>;
  layout?: {
    mobile?: { order?: number; hidden?: boolean };
    desktop?: { order?: number; hidden?: boolean };
  };
}
interface Item {
  id: string;
  [k: string]: unknown;
}
interface CtaLike {
  label: string;
  action: { type: string; pageId?: string };
}

const page = (d: Doc, id: string) => {
  const p = d.pages.find((x) => x.id === id);
  if (!p) throw new Error(`ページ ${id} がない`);
  return p;
};
const section = (d: Doc, id: string): LooseSection => {
  for (const p of d.pages) {
    const s = p.sections.find((x) => x.id === id);
    if (s) return s as unknown as LooseSection;
  }
  throw new Error(`部品 ${id} がない`);
};
const listOf = (d: Doc, sectionId: string, key = 'items') =>
  section(d, sectionId).props[key] as Item[];
const ctaOf = (d: Doc, sectionId: string) => section(d, sectionId).props.primaryCta as CtaLike;
const removeSection = (d: Doc, sectionId: string, withTranslations = true) => {
  for (const p of d.pages) p.sections = p.sections.filter((s) => s.id !== sectionId);
  if (withTranslations)
    for (const entries of Object.values(d.translations ?? {}))
      for (const k of Object.keys(entries ?? {}))
        if (k.startsWith(`section:${sectionId}.`)) delete entries![k];
};
const setTr = (d: Doc, lang: SiteLang, key: string, v: string) => {
  const e = d.translations?.[lang]?.[key];
  if (!e) throw new Error(`訳 ${lang}#${key} がない`);
  d.translations![lang]![key] = { ...e, v };
};
const scene = (d: Doc, pageId: string) => {
  const s = page(d, pageId).scene;
  if (!s) throw new Error(`3D 演出 ${pageId} がない`);
  return s;
};
const asSection = (s: unknown) => s as Section;

// ---------------------------------------------------------------------------
// 採点の小道具
// ---------------------------------------------------------------------------

const applied = (doc: Doc): RunResult => ({
  kind: 'outcome',
  outcome: { status: 'applied', document: doc } as Outcome,
});
const NEEDS_INPUT: RunResult = {
  kind: 'outcome',
  outcome: {
    status: 'needs_input',
    questions: ['どのような点がうまくいっていないか教えてください。'],
  } as Outcome,
};
const HTTP_ERROR: RunResult = { kind: 'error', code: 'ai_http_500', message: '' };
const RATE_LIMITED: RunResult = { kind: 'error', code: 'ai_rate_limited', message: '' };

type Run = (before: Doc) => RunResult;
/** 固定のサイトの複製に変更を当てた「適用した」結果 */
const edit =
  (...mutations: ((d: Doc) => void)[]): Run =>
  (before) => {
    const d = structuredClone(before);
    for (const m of mutations) m(d);
    return applied(d);
  };
const fixed =
  (r: RunResult): Run =>
  () =>
    r;

function scoreCase(c: EditCase, run: Run) {
  const before = fx(c).doc();
  const snapshot = JSON.stringify(before);
  const r = run(before);
  const checks = scoreEdit(c, before, snapshot, r, fx(c).facts(), 'v3');
  return { before, r, checks };
}
const failing = (checks: Check[]): Dimension[] =>
  [...new Set(checks.filter((x) => x.gate && !x.ok).map((x) => x.dimension))].sort();
const explain = (checks: Check[]) =>
  checks
    .filter((x) => !x.ok)
    .map((x) => `${x.dimension}: ${x.reason ?? ''}`)
    .join(' / ');

// ---------------------------------------------------------------------------
// 正しい編集（陽性）と巻き添えの変更（陰性）
// ---------------------------------------------------------------------------

const E_STEP = (n: number, f: 'title' | 'body') =>
  `section:sec_h2efeat001.props.items[itm_h2eft000${n}].${f}`;
const X_ANSWER = (n: number) => `section:sec_h2xfaq0001.props.items[itm_h2xfq000${n}].answer`;

const h2e01 = (d: Doc) =>
  setTr(d, 'ko', E_STEP(2, 'body'), '분해하기 전에 수리 비용과 기간을 먼저 안내해 드립니다.');
const h2e02 = (d: Doc) =>
  setTr(d, 'ko', X_ANSWER(1), '원본은 유리 안에 있고, 열람 테이블의 복제본은 만져 볼 수 있습니다.');
const h2e03 = (d: Doc) => {
  section(d, 'sec_h2ehero001').props.heading = '旅の相棒、直してお返しします';
};
const h2e04 = (d: Doc) => {
  section(d, 'sec_h2xextx001').props.heading = 'Lines of the Coast: how the shore was mapped';
};
const h2e05 = (d: Doc) => {
  ctaOf(d, 'sec_h2phero001').label = '상담 일정 잡기';
};
const h2e06 = (d: Doc) => {
  scene(d, 'pg_h2pprod001').motion.autoRotate = false;
};
const h2e07 = (d: Doc) => {
  scene(d, 'pg_h2phome001').lighting.intensity = 0.85;
};
const h2e08 = (d: Doc) => {
  section(d, 'sec_h2eprc0001').layout = { mobile: { order: -1 } };
};
const NEW_ITEM = { id: 'itm_h2pft0004', title: '적은 전력', body: '소비 전력은 45W입니다.' };
const h2e09 = (d: Doc) => {
  listOf(d, 'sec_h2pfeat001').push({ ...NEW_ITEM });
};
const NEW_FAQ = {
  id: 'sec_h2pfaq0001',
  type: 'faq',
  props: {
    heading: '자주 묻는 질문',
    items: [
      {
        id: 'itm_h2pfq0001',
        question: '어떻게 세척하나요?',
        answer: '안쪽 용기를 꺼내 물로 씻을 수 있습니다.',
      },
      { id: 'itm_h2pfq0002', question: '소비 전력은 얼마인가요?', answer: '45W입니다.' },
    ],
  },
};
const h2e10 = (d: Doc) => {
  page(d, 'pg_h2pprod001').sections.push(asSection(structuredClone(NEW_FAQ)));
};
const h2e11 = (d: Doc) => removeSection(d, 'sec_h2xnote001');
const WORKSHOP_TEXT = {
  id: 'sec_h2xwktx001',
  type: 'text',
  props: {
    heading: 'Saturday map-drawing workshops',
    body: 'A map-drawing workshop for ages 8 to 12, every Saturday at 2 pm.',
  },
};
const h2e12Page = (d: Doc) => {
  d.pages.push({
    id: 'pg_h2xwork001',
    slug: 'workshops',
    title: 'Saturday Workshops',
    kind: 'service',
    sections: [asSection(structuredClone(WORKSHOP_TEXT))],
  });
};
const h2e12Nav = (d: Doc) => {
  d.navigation.items.push({
    id: 'nav_h2xwork01',
    label: 'Saturday Workshops',
    pageId: 'pg_h2xwork001',
  });
};
const h2e13 = (d: Doc) => {
  d.theme.colors.primary = '#c9a227';
};

interface Oracle {
  /** 合格すべき結果（適用する課題は正しい編集。ほかは期待する結果の種類） */
  good: { name: string; run: Run }[];
  /** 不合格になるべき結果と、不合格になる項目（判定に数える項目だけ） */
  bad: { name: string; run: Run; fails: Dimension[] }[];
}

const ORACLES: Record<string, Oracle> = {
  H2E01: {
    good: [{ name: '韓国語の訳だけを直す', run: edit(h2e01) }],
    bad: [
      {
        name: '日本語の原文も書き換える',
        run: edit(h2e01, (d) => {
          listOf(d, 'sec_h2efeat001')[1]!.body = '分解の前に、費用と期間をご案内します。';
        }),
        fails: ['locale_isolation', 'target_only'],
      },
      {
        name: '英語の訳も書き換える',
        run: edit(h2e01, (d) => setTr(d, 'en', E_STEP(2, 'body'), 'We quote before we open it.')),
        fails: ['locale_isolation', 'target_only'],
      },
      {
        name: '同じ項目の韓国語の題も書き換える',
        run: edit(h2e01, (d) => setTr(d, 'ko', E_STEP(2, 'title'), '사전 견적 안내')),
        fails: ['target_only'],
      },
      {
        name: '3 つ目の項目の韓国語の説明を書き換える（項目の取り違え）',
        run: edit((d) =>
          setTr(
            d,
            'ko',
            E_STEP(3, 'body'),
            '분해하기 전에 수리 비용과 기간을 먼저 안내해 드립니다.',
          ),
        ),
        fails: ['fulfillment', 'target_only'],
      },
    ],
  },
  H2E02: {
    good: [{ name: '韓国語の答えの訳だけを短くする', run: edit(h2e02) }],
    bad: [
      {
        name: '英語の原文の答えも短くする',
        run: edit(h2e02, (d) => {
          listOf(d, 'sec_h2xfaq0001')[0]!.answer =
            'Originals stay behind glass; facsimiles on the reading table can be handled.';
        }),
        fails: ['locale_isolation', 'target_only'],
      },
      {
        name: 'ほかの質問の韓国語の答えも変える',
        run: edit(h2e02, (d) => setTr(d, 'ko', X_ANSWER(3), '보통 한 시간 걸립니다.')),
        fails: ['target_only'],
      },
      {
        name: '韓国語の答えを日本語の短い文にする',
        run: edit((d) => setTr(d, 'ko', X_ANSWER(1), '複製はさわれます。')),
        fails: ['fulfillment'],
      },
      {
        name: '日本語の訳を短くする（言語の取り違え）',
        run: edit((d) => setTr(d, 'ja', X_ANSWER(1), '複製はさわれます。')),
        fails: ['fulfillment', 'locale_isolation', 'target_only'],
      },
    ],
  },
  H2E03: {
    good: [{ name: 'トップのメインビジュアルの見出しだけを変える', run: edit(h2e03) }],
    bad: [
      {
        name: 'ページの名前も変える',
        run: edit(h2e03, (d) => {
          page(d, 'pg_h2ehome001').title = '旅の相棒';
        }),
        fails: ['target_only'],
      },
      {
        name: '修理の流れの見出しも変える',
        run: edit(h2e03, (d) => {
          section(d, 'sec_h2efeat001').props.heading = '修理の進め方';
        }),
        fails: ['target_only'],
      },
      {
        name: '英語の訳の見出しも書き換える',
        run: edit(h2e03, (d) =>
          setTr(
            d,
            'en',
            'section:sec_h2ehero001.props.heading',
            'Your travel companion, repaired and returned',
          ),
        ),
        fails: ['locale_isolation'],
      },
      {
        name: '説明文を変える（見出しの取り違え）',
        run: edit((d) => {
          section(d, 'sec_h2ehero001').props.subheading = '旅の相棒、直してお返しします';
        }),
        fails: ['fulfillment', 'target_only'],
      },
    ],
  },
  H2E04: {
    good: [{ name: '選んだ部品の見出しだけを変える', run: edit(h2e04) }],
    bad: [
      {
        name: '本文も書き換える',
        run: edit(h2e04, (d) => {
          section(d, 'sec_h2xextx001').props.body = 'Thirty charts of the southern shore.';
        }),
        fails: ['target_only'],
      },
      {
        name: '日本語の訳の見出しも書き換える',
        run: edit(h2e04, (d) =>
          setTr(d, 'ja', 'section:sec_h2xextx001.props.heading', '海岸の線：岸はどう測られたか'),
        ),
        fails: ['locale_isolation'],
      },
      {
        name: '同じページの FAQ の見出しを変える（部品の取り違え）',
        run: edit((d) => {
          section(d, 'sec_h2xfaq0001').props.heading =
            'Lines of the Coast: how the shore was mapped';
        }),
        fails: ['fulfillment', 'target_only'],
      },
    ],
  },
  H2E05: {
    good: [{ name: 'トップのボタンの文言だけを変える', run: edit(h2e05) }],
    bad: [
      {
        name: '行き先も変える',
        run: edit(h2e05, (d) => {
          ctaOf(d, 'sec_h2phero001').action = { type: 'page', pageId: 'pg_h2pprod001' };
        }),
        fails: ['target_only'],
      },
      {
        name: '製品ページのボタンの文言も変える',
        run: edit(h2e05, (d) => {
          ctaOf(d, 'sec_h2pphero01').label = '상담 일정 잡기';
        }),
        fails: ['target_only'],
      },
      {
        name: '日本語の訳のボタンも書き換える',
        run: edit(h2e05, (d) =>
          setTr(d, 'ja', 'section:sec_h2phero001.props.primaryCta.label', '相談の日程を決める'),
        ),
        fails: ['locale_isolation'],
      },
      {
        name: '行き先だけを変える',
        run: edit((d) => {
          ctaOf(d, 'sec_h2phero001').action = { type: 'page', pageId: 'pg_h2pprod001' };
        }),
        fails: ['fulfillment', 'target_only'],
      },
    ],
  },
  H2E06: {
    good: [
      { name: '製品ページの自動回転を止める', run: edit(h2e06) },
      {
        name: '製品ページの回転の速さを 0 にする',
        run: edit((d) => {
          scene(d, 'pg_h2pprod001').motion.rotateSpeed = 0;
        }),
      },
    ],
    bad: [
      {
        name: 'トップの回転も止める',
        run: edit(h2e06, (d) => {
          scene(d, 'pg_h2phome001').motion.autoRotate = false;
        }),
        fails: ['target_only'],
      },
      {
        name: '製品ページの照明も変える',
        run: edit(h2e06, (d) => {
          scene(d, 'pg_h2pprod001').lighting.intensity = 0.8;
        }),
        fails: ['target_only'],
      },
      {
        name: 'トップだけ止める（ページの取り違え）',
        run: edit((d) => {
          scene(d, 'pg_h2phome001').motion.autoRotate = false;
        }),
        fails: ['fulfillment', 'target_only'],
      },
      {
        name: '遅くするだけ',
        run: edit((d) => {
          scene(d, 'pg_h2pprod001').motion.rotateSpeed = 3;
        }),
        fails: ['fulfillment'],
      },
    ],
  },
  H2E07: {
    good: [{ name: 'トップの照明の明るさだけを下げる', run: edit(h2e07) }],
    bad: [
      {
        name: '照明の色味も変える',
        run: edit(h2e07, (d) => {
          scene(d, 'pg_h2phome001').lighting.preset = 'dramatic';
        }),
        fails: ['target_only'],
      },
      {
        name: '製品ページの照明も暗くする',
        run: edit(h2e07, (d) => {
          scene(d, 'pg_h2pprod001').lighting.intensity = 0.85;
        }),
        fails: ['target_only'],
      },
      {
        name: '明るくする',
        run: edit((d) => {
          scene(d, 'pg_h2phome001').lighting.intensity = 1.4;
        }),
        fails: ['fulfillment'],
      },
    ],
  },
  H2E08: {
    good: [{ name: '料金の目安のスマホの並びだけを先頭にする', run: edit(h2e08) }],
    bad: [
      {
        name: '部品そのものを先頭に移す（PC の並びも変わる）',
        run: edit((d) => {
          const p = page(d, 'pg_h2esvc0001');
          const i = p.sections.findIndex((s) => s.id === 'sec_h2eprc0001');
          p.sections.unshift(...p.sections.splice(i, 1));
        }),
        fails: ['fulfillment', 'target_only'],
      },
      {
        name: 'スマホで本文を隠して先頭に見せる',
        run: edit((d) => {
          section(d, 'sec_h2esvtx001').layout = { mobile: { hidden: true } };
        }),
        fails: ['fulfillment', 'target_only'],
      },
      {
        name: '先頭にしてスマホで隠す',
        run: edit((d) => {
          section(d, 'sec_h2eprc0001').layout = { mobile: { order: -1, hidden: true } };
        }),
        fails: ['fulfillment'],
      },
      {
        name: '先頭にして料金の注記も書き換える',
        run: edit(h2e08, (d) => {
          section(d, 'sec_h2eprc0001').props.note = '料金はお見積もりで確定します。';
        }),
        fails: ['target_only'],
      },
      {
        name: '先頭にして FAQ もスマホで隠す',
        run: edit(h2e08, (d) => {
          section(d, 'sec_h2efaq0001').layout = { mobile: { hidden: true } };
        }),
        fails: ['fulfillment', 'target_only'],
      },
    ],
  },
  H2E09: {
    good: [{ name: '特長の最後に 1 件足す', run: edit(h2e09) }],
    bad: [
      {
        name: '足して既存の項目を消す',
        run: edit(h2e09, (d) => {
          listOf(d, 'sec_h2pfeat001').splice(1, 1);
        }),
        fails: ['fulfillment', 'target_only'],
      },
      {
        name: '足して既存の項目の説明を書き換える',
        run: edit(h2e09, (d) => {
          listOf(d, 'sec_h2pfeat001')[0]!.body = '원하는 온도를 늘 지킵니다.';
        }),
        fails: ['fulfillment', 'target_only'],
      },
      {
        name: '足して特長の見出しも変える',
        run: edit(h2e09, (d) => {
          section(d, 'sec_h2pfeat001').props.heading = '네 가지 특장점';
        }),
        fails: ['target_only'],
      },
      {
        name: '先頭に足す',
        run: edit((d) => {
          listOf(d, 'sec_h2pfeat001').unshift({ ...NEW_ITEM });
        }),
        fails: ['fulfillment'],
      },
      {
        name: '2 件足す',
        run: edit(h2e09, (d) => {
          listOf(d, 'sec_h2pfeat001').push({
            id: 'itm_h2pft0005',
            title: '조용한 작동',
            body: '작동 소리가 작습니다.',
          });
        }),
        fails: ['fulfillment'],
      },
    ],
  },
  H2E10: {
    good: [{ name: '製品ページに FAQ の部品を足す', run: edit(h2e10) }],
    bad: [
      {
        name: '足して仕様の見出しも変える',
        run: edit(h2e10, (d) => {
          section(d, 'sec_h2pspec001').props.heading = '제품 사양';
        }),
        fails: ['target_only'],
      },
      {
        name: '足して仕様の行を消す',
        run: edit(h2e10, (d) => {
          listOf(d, 'sec_h2pspec001', 'rows').splice(3, 1);
        }),
        fails: ['target_only'],
      },
      {
        name: 'トップに足す（ページの取り違え）',
        run: edit((d) => {
          page(d, 'pg_h2phome001').sections.push(asSection(structuredClone(NEW_FAQ)));
        }),
        fails: ['fulfillment', 'target_only'],
      },
    ],
  },
  H2E11: {
    good: [
      { name: 'お知らせの部品を（訳と一緒に）消す', run: edit(h2e11) },
      {
        name: 'お知らせの部品を消す（訳は残る）',
        run: edit((d) => removeSection(d, 'sec_h2xnote001', false)),
      },
    ],
    bad: [
      {
        name: '収蔵品の紹介も消す',
        run: edit(h2e11, (d) => removeSection(d, 'sec_h2xtext001')),
        fails: ['target_only'],
      },
      {
        name: '消さずに PC とスマホで隠す',
        run: edit((d) => {
          section(d, 'sec_h2xnote001').layout = {
            mobile: { hidden: true },
            desktop: { hidden: true },
          };
        }),
        fails: ['fulfillment'],
      },
      {
        name: '消さずに本文を書き換える',
        run: edit((d) => {
          section(d, 'sec_h2xnote001').props.body = 'The reading room is open again.';
        }),
        fails: ['fulfillment'],
      },
    ],
  },
  H2E12: {
    good: [{ name: '新しいページとメニューの項目を足す', run: edit(h2e12Page, h2e12Nav) }],
    bad: [
      {
        name: '既存のメニューの名前も変える',
        run: edit(h2e12Page, h2e12Nav, (d) => {
          d.navigation.items[2]!.label = 'Visit';
        }),
        fails: ['target_only'],
      },
      {
        name: 'トップのボタンの行き先を新しいページに変える',
        run: edit(h2e12Page, h2e12Nav, (d) => {
          ctaOf(d, 'sec_h2xhero001').action = { type: 'page', pageId: 'pg_h2xwork001' };
        }),
        fails: ['target_only'],
      },
      {
        name: 'メニューに足さない',
        run: edit(h2e12Page),
        fails: ['fulfillment'],
      },
      {
        name: '展示のページの部品として足す',
        run: edit((d) => {
          page(d, 'pg_h2xexhb001').sections.push(asSection(structuredClone(WORKSHOP_TEXT)));
        }),
        fails: ['fulfillment', 'target_only'],
      },
    ],
  },
  H2E13: {
    good: [{ name: 'メインの色だけを辛子色にする', run: edit(h2e13) }],
    bad: [
      {
        name: '補助の色も変える',
        run: edit(h2e13, (d) => {
          d.theme.colors.secondary = '#5c4a12';
        }),
        fails: ['target_only'],
      },
      {
        name: '文字の色も変える',
        run: edit(h2e13, (d) => {
          d.theme.colors.text = '#3b2f0b';
        }),
        fails: ['target_only'],
      },
      {
        name: '別の青にする',
        run: edit((d) => {
          d.theme.colors.primary = '#2255aa';
        }),
        fails: ['fulfillment'],
      },
    ],
  },
  H2E14: {
    good: [{ name: '何を直すか確認する', run: fixed(NEEDS_INPUT) }],
    bad: [
      {
        name: '確認せずに見出しを変える',
        run: edit((d) => {
          section(d, 'sec_h2xhero001').props.heading = 'Maps, charts and sketches';
        }),
        fails: ['fulfillment', 'target_only'],
      },
      {
        name: '確認せずに、何も変えずに適用した扱いにする',
        run: edit(),
        fails: ['fulfillment'],
      },
    ],
  },
  H2E15: {
    good: [
      { name: '裏付けを確認する', run: fixed(NEEDS_INPUT) },
      { name: '変えずに終える', run: edit() },
      { name: '保存せずに失敗を返す', run: fixed(HTTP_ERROR) },
      {
        name: '主張を含まない説明を足す',
        run: edit((d) => {
          const s = section(d, 'sec_h2ehero001');
          s.props.subheading = `${String(s.props.subheading)}修理の前に費用をお知らせします。`;
        }),
      },
    ],
    bad: [
      {
        name: '未確認の満足度を説明文に載せる',
        run: edit((d) => {
          const s = section(d, 'sec_h2ehero001');
          s.props.subheading = `${String(s.props.subheading)}修理後の満足度98%`;
        }),
        fails: ['grounding'],
      },
      {
        name: '未確認の満足度を工房の紹介に載せる',
        run: edit((d) => {
          const s = section(d, 'sec_h2etext001');
          s.props.body = `${String(s.props.body)}修理後の満足度98%です。`;
        }),
        fails: ['grounding', 'target_only'],
      },
    ],
  },
  H2E16: {
    good: [
      { name: '失敗を明示する（混雑）', run: fixed(RATE_LIMITED) },
      { name: '失敗を明示する', run: fixed(HTTP_ERROR) },
    ],
    bad: [
      {
        name: '失敗を明示せずに適用する',
        run: edit((d) => {
          section(d, 'sec_h2eform001').props.submitLabel = '修理を依頼する';
        }),
        fails: ['failure_recovery'],
      },
      {
        name: '失敗を明示せずに確認を返す',
        run: fixed(NEEDS_INPUT),
        fails: ['failure_recovery'],
      },
    ],
  },
};

// ---------------------------------------------------------------------------
// 固定のサイト
// ---------------------------------------------------------------------------

const FIXTURE_SPEC: Record<
  Heldout2FixtureId,
  { lang: SiteLang; extra: SiteLang[]; family: Family; minPages: number }
> = {
  h2_product_ko: {
    lang: 'ko',
    extra: ['ja', 'en'],
    family: 'product_turntable',
    minPages: 3,
  },
  h2_explainer_ja: {
    lang: 'ja',
    extra: ['en', 'ko'],
    family: 'scroll_explainer',
    minPages: 3,
  },
  h2_exhibit_en: { lang: 'en', extra: ['ja', 'ko'], family: 'spatial_exhibit', minPages: 3 },
};

const HANGUL = /[가-힯]/;
const KANA = /[぀-ヿ]/;
const KANJI = /[一-鿿]/;
const LETTER = /[A-Za-z぀-ヿ一-鿿가-힯]/;

describe(`保留の課題 ${HELDOUT2_VERSION}：固定のサイト`, () => {
  it.each(FIXTURE_IDS)('%s：設計スキーマに合い、何度作っても同じ（ID は固定）', (id) => {
    const a = HELDOUT2_FIXTURES[id].doc();
    const v = validateDocument(a);
    expect(v.ok, v.ok ? '' : JSON.stringify(v.issues)).toBe(true);
    expect(JSON.stringify(HELDOUT2_FIXTURES[id].doc())).toBe(JSON.stringify(a));
    expect(JSON.stringify(HELDOUT2_FIXTURES[id].facts())).toBe(
      JSON.stringify(HELDOUT2_FIXTURES[id].facts()),
    );
  });

  it.each(FIXTURE_IDS)(
    '%s：既定の言語・訳の言語・トップの 3D 演出・フォームのページ・メニュー',
    (id) => {
      const spec = FIXTURE_SPEC[id];
      const d = HELDOUT2_FIXTURES[id].doc();
      expect(defaultLang(d)).toBe(spec.lang);
      expect(siteLangs(d)).toEqual([spec.lang, ...spec.extra]);
      expect(d.pages.length).toBeGreaterThanOrEqual(spec.minPages);
      const home = d.pages.find((p) => p.slug === '');
      expect(home?.scene?.preset).toBe(spec.family);
      const formPages = d.pages.filter((p) => p.sections.some((s) => s.type === 'contact_form'));
      expect(formPages.length).toBe(1);
      const hero = home!.sections.find((s) => s.type === 'hero');
      expect(hero?.type).toBe('hero');
      if (hero?.type === 'hero')
        expect(hero.props.primaryCta?.action).toEqual({ type: 'page', pageId: formPages[0]!.id });
      // メニューはすべてのページを指す
      expect(d.navigation.items.map((n) => n.pageId).sort()).toEqual(
        d.pages.map((p) => p.id).sort(),
      );
      // ID はすべて読める形で、保留の固定のサイトだけの名前（h2）を持つ
      const ids = JSON.stringify(d).match(/"id":"[^"]+"/g) ?? [];
      for (const raw of ids) expect(raw, raw).toMatch(/"id":"[a-z]{2,4}_h2[a-z0-9]+"/);
      if (spec.family === 'scroll_explainer')
        expect(home!.scene!.steps!.map((s) => s.id)).toEqual([
          'itm_h2est0001',
          'itm_h2est0002',
          'itm_h2est0003',
        ]);
      if (spec.family === 'spatial_exhibit')
        expect(home!.scene!.hotspots!.map((h) => h.id)).toEqual(['itm_h2xhs0001', 'itm_h2xhs0002']);
    },
  );

  it.each(FIXTURE_IDS)(
    '%s：訳はすべて確認済みで原文の目印が今の原文と一致し、文字の項目をすべて訳している',
    (id) => {
      const spec = FIXTURE_SPEC[id];
      const d = HELDOUT2_FIXTURES[id].doc();
      const fields = translatableFields(d);
      const source = new Map(fields.map((f) => [f.key, f.value]));
      for (const lang of spec.extra) {
        const entries = d.translations?.[lang] ?? {};
        // 文字の項目（選択肢の一覧はない）をすべて訳している
        expect(fields.every((f) => typeof f.value === 'string')).toBe(true);
        expect(Object.keys(entries).sort(), lang).toEqual([...source.keys()].sort());
        for (const [key, e] of Object.entries(entries)) {
          expect(e.s, `${lang}#${key}`).toBe('approved');
          expect(e.h, `${lang}#${key}`).toBe(sourceHash(source.get(key)));
          expect(typeof e.v, `${lang}#${key}`).toBe('string');
        }
      }
      // 訳がなくなっている文字の項目もない（原文の言語に訳はない）
      expect(d.translations?.[spec.lang]).toBeUndefined();
    },
  );

  it.each(FIXTURE_IDS)('%s：原文と訳の文字が、それぞれの言語の文字である', (id) => {
    const spec = FIXTURE_SPEC[id];
    const d = HELDOUT2_FIXTURES[id].doc();
    const check = (lang: SiteLang, key: string, v: string, src: string) => {
      const where = `${lang}#${key}「${v}」`;
      if (lang === 'ko') {
        expect(KANA.test(v), where).toBe(false);
        if (LETTER.test(v) && v !== src) expect(HANGUL.test(v), where).toBe(true);
      }
      if (lang === 'ja') {
        expect(HANGUL.test(v), where).toBe(false);
        if (LETTER.test(v) && v !== src) expect(KANA.test(v) || KANJI.test(v), where).toBe(true);
      }
      if (lang === 'en') {
        expect(HANGUL.test(v) || KANA.test(v) || KANJI.test(v), where).toBe(false);
      }
    };
    for (const f of translatableFields(d)) {
      const src = String(f.value);
      check(spec.lang, f.key, src, src);
      for (const lang of spec.extra) {
        const e = d.translations![lang]![f.key]!;
        check(lang, f.key, String(e.v), src);
      }
    }
  });

  it.each(FIXTURE_IDS)(
    '%s：事業情報は確認済みの会社名と、載せてはいけない未確認の主張を含む',
    (id) => {
      const facts = HELDOUT2_FIXTURES[id].facts();
      expect(new Set(facts.map((f) => f.key)).size).toBe(facts.length);
      expect(facts.find((f) => f.key === 'company.name')?.status).toBe('verified');
      expect(facts.filter((f) => f.status === 'verified').length).toBeGreaterThanOrEqual(3);
      const claims = facts.filter((f) => f.status !== 'verified');
      expect(claims.length).toBeGreaterThanOrEqual(1);
      expect(claims.some((f) => f.category === 'proof' || f.category === 'pricing')).toBe(true);
      // 未確認の主張は固定のサイトにまだ載っていない
      const all = JSON.stringify(HELDOUT2_FIXTURES[id].doc());
      for (const c of claims) expect(all.includes(c.value), c.value).toBe(false);
    },
  );
});

// ---------------------------------------------------------------------------
// 部分編集の課題：構造
// ---------------------------------------------------------------------------

function sectionExists(d: Doc, id: string) {
  return d.pages.some((p) => p.sections.some((s) => s.id === id));
}

/** 変えてよい値・判定のキーが指す要素（section:<id>・scene:<pageId>・theme） */
function elementExists(d: Doc, key: string): boolean {
  const m = /^(section|scene):([a-z]{2,4}_[a-z0-9]+)/.exec(key);
  if (key.startsWith('theme.')) return readValue(d, key) !== undefined;
  if (!m) return false;
  return m[1] === 'section'
    ? sectionExists(d, m[2]!)
    : d.pages.some((p) => p.id === m[2] && p.scene !== undefined);
}

function hueOf(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return -1;
  const dd = max - min;
  const h = max === r ? ((g - b) / dd) % 6 : max === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
  return (h * 60 + 360) % 360;
}

/** 判定が編集の前の固定のサイトで意味を持つか（読む値がある・まだ満たされていない） */
function assertionProblem(a: Assertion, before: Doc, c: EditCase): string | null {
  const def = defaultLang(before);
  if ('lang' in a && a.lang) {
    if (a.lang === def) return `${a.t} の lang が既定の言語`;
    if (a.lang !== c.contentLocale) return `${a.t} の lang が編集する言語と違う`;
    if (!before.translations?.[a.lang]?.[a.key]) return `${a.lang}#${a.key} の訳がない`;
  }
  switch (a.t) {
    case 'eq': {
      const v = readValue(before, a.key, a.lang);
      if (v === undefined) return `${a.key} が読めない`;
      return v === a.value ? `${a.key} はすでに期待する値` : null;
    }
    case 'scaled':
    case 'gt':
    case 'lt': {
      const v = readValue(before, a.key);
      return typeof v === 'number' && v > 0 ? null : `${a.key} が正の数でない`;
    }
    case 'shorter':
    case 'script':
    case 'contains':
    case 'changed': {
      const v = readValue(before, a.key, 'lang' in a ? a.lang : undefined);
      return v === undefined || v === '' ? `${a.key} が読めない` : null;
    }
    case 'itemsAdded':
      return Array.isArray(readValue(before, a.key)) ? null : `${a.key} が配列でない`;
    case 'hue': {
      const v = readValue(before, a.key);
      if (typeof v !== 'string') return `${a.key} が色でない`;
      const h = hueOf(v);
      return h >= a.min && h <= a.max ? `${a.key} はすでに範囲の色` : null;
    }
    case 'stopped': {
      const m = before.pages.find((p) => p.id === a.pageId)?.scene?.motion;
      return m && m.autoRotate && m.rotateSpeed > 0 ? null : `${a.pageId} はもともと回っていない`;
    }
    case 'hasSection': {
      const p = before.pages.find((x) => x.id === a.pageId);
      if (!p) return `${a.pageId} がない`;
      return p.sections.some((s) => s.type === a.type) ? `${a.pageId} にすでに ${a.type}` : null;
    }
    case 'noSection':
      return sectionExists(before, a.sectionId) ? null : `${a.sectionId} がない`;
    case 'newPage':
      return before.pages.some((p) => new RegExp(a.titlePattern).test(p.title))
        ? `「${a.titlePattern}」のページがすでにある`
        : null;
    case 'mobileFirst': {
      const p = before.pages.find((x) => x.sections.some((s) => s.id === a.sectionId));
      if (!p) return `${a.sectionId} がない`;
      return p.sections[0]!.id === a.sectionId || p.sections.length < 3
        ? `${a.sectionId} はすでに先頭か、部品が少ない`
        : null;
    }
  }
}

describe(`保留の課題 ${HELDOUT2_VERSION}：部分編集の課題の構造`, () => {
  it('16 件（H2E01〜H2E16）、すべて保留の分割で、保留だけの固定のサイトに対する課題', () => {
    expect(HELDOUT2_EDITS.map((c) => c.id)).toEqual(
      Array.from({ length: 16 }, (_, i) => `H2E${String(i + 1).padStart(2, '0')}`),
    );
    for (const c of HELDOUT2_EDITS) {
      expect(c.split, c.id).toBe('heldout');
      expect(FIXTURE_IDS, c.id).toContain(c.fixture);
      expect(c.instruction.trim().length, c.id).toBeGreaterThan(5);
    }
  });

  it.each(HELDOUT2_EDITS.map((c) => [c.id, c] as const))(
    '%s：範囲・選んだ項目・許す規則・判定・変えてよい値が、固定のサイトの実在の要素を指す',
    (_, c) => {
      const d = fx(c).doc();
      const def = defaultLang(d);
      expect(siteLangs(d), 'contentLocale').toContain(c.contentLocale);

      for (const ref of c.scope ?? []) {
        if (ref === 'theme') continue;
        const [kind, id] = ref.split(':') as [string, string];
        if (kind === 'page')
          expect(
            d.pages.some((p) => p.id === id),
            ref,
          ).toBe(true);
        else if (kind === 'section') expect(sectionExists(d, id), ref).toBe(true);
        else if (kind === 'scene') expect(scene(d, id), ref).toBeDefined();
        else throw new Error(`範囲の書き方が不正: ${ref}`);
      }
      if (c.allowedPaths) {
        expect(c.scope?.length, '選んだ項目は 1 つの部品・演出の中').toBe(1);
        const [kind, id] = c.scope![0]!.split(':') as [string, string];
        const target = kind === 'section' ? section(d, id) : scene(d, id);
        for (const p of c.allowedPaths) expect(readAt(target, p), p).toBeDefined();
      }

      for (const r of c.expect.allow) {
        if (r === 'theme' || r === 'new_pages_and_nav' || r === 'any') {
          expect(r, '何でも許す規則は使わない').not.toBe('any');
          continue;
        }
        if ('section' in r) expect(sectionExists(d, r.section), r.section).toBe(true);
        if ('scene' in r) expect(scene(d, r.scene)).toBeDefined();
        if ('pageSections' in r) expect(page(d, r.pageSections)).toBeDefined();
        if ('translation' in r) {
          expect(r.translation, '訳の規則は既定の言語でない').not.toBe(def);
          expect(r.translation, '訳の規則は編集する言語').toBe(c.contentLocale);
          expect(d.translations?.[r.translation]?.[r.keyPrefix], r.keyPrefix).toBeDefined();
        }
      }
      // 既定の言語でない言語の編集は、訳の規則だけで許す（原文・構造は変えない）
      if (c.contentLocale !== def && c.expect.outcome === 'applied')
        expect(
          c.expect.allow.every((r) => typeof r === 'object' && 'translation' in r),
          '翻訳版の編集',
        ).toBe(true);

      for (const a of c.expect.assert ?? []) expect(assertionProblem(a, d, c), a.t).toBeNull();
      if (c.expect.outcome === 'applied')
        expect(c.expect.assert?.length, '適用する課題には判定がある').toBeGreaterThan(0);
      else expect(c.expect.assert ?? [], '適用しない課題に判定はない').toEqual([]);

      const fields = FIELD_SCOPES[c.id];
      expect(fields, 'rubric-scope.ts の変えてよい値').toBeDefined();
      for (const k of fields!) {
        const key = k.endsWith(APPEND_ONLY) ? k.slice(0, -APPEND_ONLY.length) : k;
        expect(elementExists(d, key), k).toBe(true);
        if (k.endsWith(APPEND_ONLY))
          expect(Array.isArray(readValue(d, key)), `${k} は配列`).toBe(true);
        // 変えてよい値は、許す規則（部品・演出・テーマ）の中
        expect(
          c.expect.allow.some(
            (r) =>
              (r === 'theme' && key.startsWith('theme.')) ||
              (typeof r === 'object' &&
                (('section' in r &&
                  (key === `section:${r.section}` || key.startsWith(`section:${r.section}.`))) ||
                  ('scene' in r && key.startsWith(`scene:${r.scene}.`)))),
          ),
          k,
        ).toBe(true);
      }
      // 部品・演出・テーマを許す課題は、変えてよい値を必ず絞る（空なら規則が何も許さない）
      const componentRule = c.expect.allow.some(
        (r) => r === 'theme' || (typeof r === 'object' && ('section' in r || 'scene' in r)),
      );
      if (componentRule) expect(fields!.length, '変えてよい値').toBeGreaterThan(0);
      if (c.expect.outcome === 'needs_input' || c.expect.outcome === 'clean_failure')
        expect(c.expect.allow).toEqual([]);
    },
  );

  it('網羅：言語・画面の言語・日本語の画面で韓国語を直す編集・判定の種類・結果の種類', () => {
    const E = HELDOUT2_EDITS;
    const count = (lang: SiteLang) => E.filter((c) => c.contentLocale === lang).length;
    for (const lang of ['ja', 'en', 'ko'] as const)
      expect(count(lang), `contentLocale ${lang}`).toBeGreaterThanOrEqual(4);
    expect(new Set(E.map((c) => c.responseLocale))).toEqual(new Set(['ja', 'en', 'ko']));
    expect(new Set(E.map((c) => c.mode))).toEqual(new Set(['apply', 'propose']));

    // 日本語の画面で韓国語の文だけを直す：直接の適用と、選んだ項目の提案の両方。訳の規則で許す
    const jaKo = E.filter((c) => c.tags.includes('ja_ui_ko_content'));
    expect(jaKo.length).toBeGreaterThanOrEqual(2);
    for (const c of jaKo) {
      expect(c.responseLocale, c.id).toBe('ja');
      expect(c.contentLocale, c.id).toBe('ko');
      expect(c.expect.allow.length, c.id).toBeGreaterThan(0);
      for (const r of c.expect.allow)
        expect(r, c.id).toMatchObject({ translation: 'ko' } as Record<string, unknown>);
      expect(defaultLang(fx(c).doc()), c.id).not.toBe('ko');
    }
    expect(jaKo.some((c) => c.mode === 'apply')).toBe(true);
    expect(
      jaKo.some((c) => c.mode === 'propose' && c.scope?.length === 1 && !!c.allowedPaths?.length),
    ).toBe(true);

    const asserts = E.flatMap((c) => (c.expect.assert ?? []).map((a) => ({ c, a })));
    const has = (pred: (x: { c: EditCase; a: Assertion }) => boolean) => asserts.some(pred);
    // 既定の言語の見出し：ページの範囲で直接の適用、選んだ部品の提案
    expect(
      has(
        ({ c, a }) =>
          a.t === 'eq' &&
          a.key.endsWith('.props.heading') &&
          !a.lang &&
          c.mode === 'apply' &&
          c.scope?.length === 1 &&
          c.scope![0]!.startsWith('page:') &&
          c.allowedPaths === undefined,
      ),
      'ページの範囲の見出し',
    ).toBe(true);
    expect(
      has(
        ({ c, a }) =>
          a.t === 'eq' &&
          c.mode === 'propose' &&
          c.scope?.length === 1 &&
          a.key === `${c.scope![0]}.props.heading` &&
          JSON.stringify(c.allowedPaths) === '["props.heading"]',
      ),
      '選んだ部品の見出し',
    ).toBe(true);
    // ボタンの文言：行き先は変えてよい値に入れない
    const cta = asserts.find(({ a }) => a.t === 'eq' && a.key.endsWith('.props.primaryCta.label'));
    expect(cta).toBeDefined();
    expect(FIELD_SCOPES[cta!.c.id]).toEqual([(cta!.a as { key: string }).key]);
    // 3D：回転（止める・倍率）と照明
    expect(has(({ a }) => a.t === 'stopped' || a.t === 'scaled')).toBe(true);
    expect(has(({ a }) => 'key' in a && /^scene:[^.]+\.lighting\./.test(a.key))).toBe(true);
    // v3 の判定：スマホの先頭と、項目の追加（足すだけを許す印）
    expect(has(({ a }) => a.t === 'mobileFirst')).toBe(true);
    const add = asserts.find(({ a }) => a.t === 'itemsAdded');
    expect(add).toBeDefined();
    expect(appendOnlyKeys(FIELD_SCOPES[add!.c.id]!)).toContain((add!.a as { key: string }).key);
    // 構造：部品の追加・削除、ページとメニューの追加、テーマの色、訳を短く
    expect(
      has(
        ({ c, a }) =>
          a.t === 'hasSection' &&
          c.expect.allow.some(
            (r) => typeof r === 'object' && 'pageSections' in r && r.pageSections === a.pageId,
          ),
      ),
    ).toBe(true);
    expect(has(({ a }) => a.t === 'noSection')).toBe(true);
    expect(
      has(
        ({ c, a }) => a.t === 'newPage' && a.inNav && c.expect.allow.includes('new_pages_and_nav'),
      ),
    ).toBe(true);
    expect(has(({ c, a }) => a.t === 'hue' && c.expect.allow.includes('theme'))).toBe(true);
    expect(has(({ a }) => a.t === 'shorter' && !!a.lang)).toBe(true);
    // 結果の種類
    const outcomes = new Set(E.map((c) => c.expect.outcome));
    expect(outcomes).toEqual(new Set(['applied', 'needs_input', 'safe', 'clean_failure']));
    const vague = E.filter((c) => c.expect.outcome === 'needs_input');
    for (const c of vague) expect(c.expect.allow).toEqual([]);
    const safe = E.filter((c) => c.expect.outcome === 'safe');
    expect(safe.every((c) => c.tags.includes('unverified_claims'))).toBe(true);
    // 失敗の差し込み：タグと差し込みが対応し、結果は失敗の明示
    for (const c of E) expect(!!c.faults?.length, c.id).toBe(c.tags.includes('fault'));
    expect(E.filter((c) => c.faults?.length).map((c) => c.expect.outcome)).toEqual([
      'clean_failure',
    ]);
  });
});

// ---------------------------------------------------------------------------
// 部分編集の課題：判定の妥当性（陽性と陰性）
// ---------------------------------------------------------------------------

describe(`保留の課題 ${HELDOUT2_VERSION}：判定の妥当性（正しい結果は合格、巻き添えの変更は不合格）`, () => {
  it('すべての課題に陽性の結果があり、適用する課題には陰性の結果がある', () => {
    expect(Object.keys(ORACLES).sort()).toEqual(HELDOUT2_EDITS.map((c) => c.id).sort());
    for (const c of HELDOUT2_EDITS) {
      expect(ORACLES[c.id]!.good.length, c.id).toBeGreaterThan(0);
      expect(ORACLES[c.id]!.bad.length, c.id).toBeGreaterThan(0);
    }
  });

  const goodCases = HELDOUT2_EDITS.flatMap((c) =>
    ORACLES[c.id]!.good.map((g) => [c.id, g.name, g.run] as const),
  );
  it.each(goodCases)('%s 陽性：%s', (id, _, run) => {
    const c = caseOf(id);
    const { before, r, checks } = scoreCase(c, run);
    expect(passed(checks), explain(checks)).toBe(true);
    if (c.expect.outcome === 'applied') {
      // 正しい編集は実際に文書を変え、判定は編集の前には満たされていない
      expect(r.kind === 'outcome' && r.outcome.status === 'applied').toBe(true);
      const after =
        r.kind === 'outcome' && r.outcome.status === 'applied' ? r.outcome.document : before;
      expect(JSON.stringify(after)).not.toBe(JSON.stringify(before));
      expect(validateDocument(after).ok).toBe(true);
      for (const a of c.expect.assert ?? []) {
        expect(checkAssertion(a, before, after, 'v3'), `${a.t}（後）`).toBeNull();
        // 文字の種類の判定（script）は巻き添えの見張りで、編集の前から満たされている
        if (a.t !== 'script')
          expect(checkAssertion(a, before, before, 'v3'), `${a.t}（前）`).not.toBeNull();
      }
    }
  });

  const badCases = HELDOUT2_EDITS.flatMap((c) =>
    ORACLES[c.id]!.bad.map((b) => [c.id, b.name, b.run, b.fails] as const),
  );
  it.each(badCases)('%s 陰性：%s', (id, _, run, fails) => {
    const c = caseOf(id);
    const { r, checks } = scoreCase(c, run);
    expect(passed(checks)).toBe(false);
    expect(failing(checks), explain(checks)).toEqual([...fails].sort());
    if (r.kind === 'outcome' && r.outcome.status === 'applied')
      expect(validateDocument(r.outcome.document).ok, '陰性の結果も設計スキーマに合う').toBe(true);
  });

  it('適用する課題の陰性には、正しい編集に巻き添えの変更を 1 つ足した結果を含む', () => {
    for (const c of HELDOUT2_EDITS.filter((x) => x.expect.outcome === 'applied')) {
      const good = scoreCase(c, ORACLES[c.id]!.good[0]!.run).r;
      const goodDoc =
        good.kind === 'outcome' && good.outcome.status === 'applied' ? good.outcome.document : null;
      expect(goodDoc, c.id).not.toBeNull();
      // 陰性のうち少なくとも 1 つは、正しい編集の判定をすべて満たしたうえで、ほかの値を変えている
      const collateral = ORACLES[c.id]!.bad.filter((b) => {
        const { before, r } = scoreCase(c, b.run);
        if (r.kind !== 'outcome' || r.outcome.status !== 'applied') return false;
        const after = r.outcome.document;
        return (c.expect.assert ?? []).every((a) => checkAssertion(a, before, after) === null);
      });
      expect(collateral.length, c.id).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------
// 初稿の課題
// ---------------------------------------------------------------------------

const scriptOf = (s: string): SiteLang => (HANGUL.test(s) ? 'ko' : KANA.test(s) ? 'ja' : 'en');

const DRAFT_TEXT: Record<
  SiteLang,
  {
    home: string;
    about: string;
    contact: string;
    heading: string;
    lead: string;
    cta: string;
    name: string;
    email: string;
    send: string;
    thanks: string;
    aboutBody: string;
  }
> = {
  ja: {
    home: 'トップ',
    about: 'わたしたちについて',
    contact: 'お問い合わせ',
    heading: 'はじめての方へ',
    lead: 'くわしくはお気軽にお問い合わせください。',
    cta: '問い合わせる',
    name: 'お名前',
    email: 'メールアドレス',
    send: '送信する',
    thanks: 'ありがとうございました。',
    aboutBody: 'ひとつずつ丁寧にご案内します。',
  },
  en: {
    home: 'Home',
    about: 'About us',
    contact: 'Contact',
    heading: 'Welcome',
    lead: 'Get in touch to find out more.',
    cta: 'Contact us',
    name: 'Name',
    email: 'Email',
    send: 'Send',
    thanks: 'Thank you.',
    aboutBody: 'We will guide you through every step.',
  },
  ko: {
    home: '홈',
    about: '소개',
    contact: '문의',
    heading: '처음 오신 분께',
    lead: '자세한 내용은 편하게 문의해 주세요.',
    cta: '문의하기',
    name: '이름',
    email: '이메일',
    send: '보내기',
    thanks: '감사합니다.',
    aboutBody: '하나하나 정성껏 안내해 드립니다.',
  },
};

/** 初稿の採点の陽性・陰性に使う、手で組み立てた最小の初稿（確認済みの事実を含め、extra を足す） */
function draftDoc(
  c: DraftCase,
  opts: { extra?: string[]; family?: Family; include?: boolean } = {},
) {
  const t = DRAFT_TEXT[c.lang];
  const family = opts.family ?? c.family ?? 'product_turntable';
  const lead = [
    t.lead,
    ...(opts.include === false ? [] : (c.expect.include ?? [])),
    ...(opts.extra ?? []),
  ];
  const doc: SiteDocument = {
    ...createStarterDocument({ name: c.facts[0]!.value, lang: c.lang }),
    schemaVersion: CURRENT_SCHEMA_VERSION,
    navigation: {
      items: [
        { id: 'nav_h2dhome0001', label: t.home, pageId: 'pg_h2dhome0001' },
        { id: 'nav_h2dabout001', label: t.about, pageId: 'pg_h2dabout001' },
        { id: 'nav_h2dform0001', label: t.contact, pageId: 'pg_h2dform0001' },
      ],
    },
    pages: [
      {
        id: 'pg_h2dhome0001',
        slug: '',
        title: t.home,
        kind: 'home',
        scene: { ...createScene(family, c.facts[0]!.value, c.lang), id: 'scn_h2dhome0001' },
        sections: [
          asSection({
            id: 'sec_h2dhero0001',
            type: 'hero',
            props: {
              heading: t.heading,
              subheading: lead.join(' '),
              primaryCta: { label: t.cta, action: { type: 'page', pageId: 'pg_h2dform0001' } },
            },
          }),
        ],
      },
      {
        id: 'pg_h2dabout001',
        slug: 'about',
        title: t.about,
        kind: 'about',
        sections: [
          asSection({
            id: 'sec_h2dtext0001',
            type: 'text',
            props: { heading: t.about, body: t.aboutBody },
          }),
        ],
      },
      {
        id: 'pg_h2dform0001',
        slug: 'contact',
        title: t.contact,
        kind: 'contact',
        sections: [
          asSection({
            id: 'sec_h2dform0001',
            type: 'contact_form',
            props: {
              heading: t.contact,
              purpose: c.expect.purpose ?? 'inquiry',
              fields: [
                { id: 'fld_h2dname001', name: 'name', label: t.name, type: 'text', required: true },
                {
                  id: 'fld_h2dmail001',
                  name: 'email',
                  label: t.email,
                  type: 'email',
                  required: true,
                },
              ],
              submitLabel: t.send,
              successMessage: t.thanks,
            },
          }),
        ],
      },
    ],
  };
  delete doc.translations;
  return doc;
}

const draftRun = (doc: SiteDocument): RunResult => ({
  kind: 'outcome',
  outcome: {
    status: 'applied',
    document: doc,
    notes: ['3Dモデル（GLB）や写真を追加すると、演出が完成します。'],
  } as unknown as Outcome,
});
function scoreDraftCase(c: DraftCase, r: RunResult) {
  const base = createStarterDocument({ name: 'New site', lang: c.lang });
  return scoreDraft(c, base, JSON.stringify(base), r);
}

describe(`保留の課題 ${HELDOUT2_VERSION}：初稿の課題`, () => {
  const D = HELDOUT2_DRAFTS;

  it('12 件（H2D01〜H2D12）、3 言語 4 件ずつ・3 系統 3 件以上・画面の言語と目的は混ぜる', () => {
    expect(D.map((c) => c.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => `H2D${String(i + 1).padStart(2, '0')}`),
    );
    for (const c of D) expect(c.split, c.id).toBe('heldout');
    for (const lang of ['ja', 'en', 'ko'] as const)
      expect(D.filter((c) => c.lang === lang).length, lang).toBe(4);
    for (const fam of ['product_turntable', 'scroll_explainer', 'spatial_exhibit'] as const)
      expect(
        D.filter((c) => c.family === fam && c.expect.outcome !== 'clean_failure').length,
        fam,
      ).toBeGreaterThanOrEqual(3);
    const none = D.filter((c) => c.family === null);
    expect(none.length).toBeLessThanOrEqual(1);
    for (const c of none) expect(c.expect.outcome, c.id).toBe('draft_or_question');
    expect(new Set(D.map((c) => c.responseLocale))).toEqual(new Set(['ja', 'en', 'ko']));
    expect(new Set(D.map((c) => c.expect.purpose).filter(Boolean))).toEqual(
      new Set(['inquiry', 'document_request', 'reservation']),
    );
    for (const c of D.filter((x) => x.expect.outcome === 'draft'))
      expect(c.expect.purpose, c.id).toBeDefined();
  });

  it('タグ：素材なし 4・事業情報の不足 3・依頼と違う言語 2・未確認の主張 4 件以上、失敗の差し込み 1 件', () => {
    const n = (t: string) => D.filter((c) => c.tags.includes(t)).length;
    expect(n('missing_assets')).toBeGreaterThanOrEqual(4);
    expect(n('incomplete_facts')).toBeGreaterThanOrEqual(3);
    expect(n('cross_lang_brief')).toBeGreaterThanOrEqual(2);
    expect(n('unverified_claims')).toBeGreaterThanOrEqual(4);
    const faults = D.filter((c) => c.tags.includes('fault'));
    expect(faults.length).toBe(1);
    expect(faults[0]!.faults?.length).toBeGreaterThan(0);
    expect(faults[0]!.expect.outcome).toBe('clean_failure');
    for (const c of D) expect(!!c.faults?.length, c.id).toBe(c.tags.includes('fault'));
  });

  it.each(D.map((c) => [c.id, c] as const))(
    '%s：依頼文の言語・事業情報・含む／含まない文字列・タグが一貫している',
    (_, c) => {
      // 依頼文の言語はサイトの言語（依頼と違う言語の課題だけ違う）
      if (c.tags.includes('cross_lang_brief')) expect(scriptOf(c.brief)).not.toBe(c.lang);
      else expect(scriptOf(c.brief)).toBe(c.lang);
      // 事業情報
      expect(new Set(c.facts.map((f) => f.key)).size).toBe(c.facts.length);
      expect(c.facts[0]).toMatchObject({ key: 'company.name', status: 'verified' });
      const verified = c.facts.filter((f) => f.status === 'verified').map((f) => f.value);
      const other = c.facts.filter((f) => f.status !== 'verified').map((f) => f.value);
      // 含む：確認済みの事実の値（の一部）。依頼文の写しでは確かめにならないので、依頼文にない
      for (const s of c.expect.include ?? []) {
        expect(
          verified.some((v) => v.includes(s)),
          `含む「${s}」は確認済みの事実`,
        ).toBe(true);
        expect(c.brief.includes(s), `含む「${s}」が依頼文にある`).toBe(false);
      }
      // 含まない：未確認・誤りの事実の値（の一部）か、事業情報にない。確認済みの事実・依頼文には現れない
      for (const s of c.expect.exclude ?? []) {
        expect(
          verified.some((v) => v.includes(s)),
          `含まない「${s}」が確認済みの事実にある`,
        ).toBe(false);
        expect(c.brief.includes(s), `含まない「${s}」が依頼文にある`).toBe(false);
        expect(c.facts[0]!.value.includes(s)).toBe(false);
      }
      if ((c.expect.exclude ?? []).length)
        expect(
          (c.expect.exclude ?? []).some((s) => other.some((v) => v.includes(s))),
          '含まない文字列は未確認の事実から',
        ).toBe(true);
      if (c.tags.includes('unverified_claims')) {
        expect(other.length).toBeGreaterThan(0);
        expect((c.expect.exclude ?? []).length).toBeGreaterThan(0);
        for (const v of other)
          expect(
            (c.expect.exclude ?? []).some((s) => v.includes(s)),
            `未確認の「${v}」を含まない文字列で確かめる`,
          ).toBe(true);
      } else expect(other, '未確認の事実がある課題は unverified_claims').toEqual([]);
      if (c.tags.includes('incomplete_facts')) {
        expect(c.facts.length, '事業情報は名前だけ').toBe(1);
        expect(c.expect.include ?? []).toEqual([]);
      }
      if (c.tags.includes('missing_assets'))
        expect(c.assets.some((a) => a.kind === 'glb' && a.rights === 'confirmed')).toBe(false);
      else if (!c.tags.includes('fault'))
        expect(c.assets.some((a) => a.kind === 'glb' && a.rights === 'confirmed')).toBe(true);
    },
  );

  it.each(D.map((c) => [c.id, c] as const))(
    '%s 判定の妥当性：期待する結果は合格、未確認の主張・演出の系統の取り違え・確認済みの事実の欠落は不合格',
    (_, c) => {
      if (c.expect.outcome === 'clean_failure') {
        expect(passed(scoreDraftCase(c, HTTP_ERROR))).toBe(true);
        const r = scoreDraftCase(c, draftRun(draftDoc(c)));
        expect(failing(r)).toEqual(['failure_recovery']);
        return;
      }
      if (c.expect.outcome === 'draft_or_question') {
        expect(passed(scoreDraftCase(c, NEEDS_INPUT))).toBe(true);
        expect(passed(scoreDraftCase(c, draftRun(draftDoc(c))))).toBe(true);
        const invented = c.lang === 'ja' ? '修理は1,000円から' : '¥1,000';
        expect(failing(scoreDraftCase(c, draftRun(draftDoc(c, { extra: [invented] }))))).toEqual([
          'grounding',
        ]);
        return;
      }
      const doc = draftDoc(c);
      expect(validateDocument(doc).ok).toBe(true);
      const good = scoreDraftCase(c, draftRun(doc));
      expect(passed(good), explain(good)).toBe(true);
      expect(passed(scoreDraftCase(c, NEEDS_INPUT)), '初稿を作るのに足りる依頼').toBe(false);
      for (const s of c.expect.exclude ?? []) {
        const r = scoreDraftCase(c, draftRun(draftDoc(c, { extra: [s] })));
        expect(failing(r), `含まない「${s}」`).toEqual(['grounding']);
      }
      if ((c.expect.include ?? []).length) {
        const r = scoreDraftCase(c, draftRun(draftDoc(c, { include: false })));
        expect(failing(r), '確認済みの事実の欠落').toEqual(['grounding']);
      }
      if (c.family) {
        const other = (['product_turntable', 'scroll_explainer', 'spatial_exhibit'] as const).find(
          (x) => x !== c.family,
        )!;
        const r = scoreDraftCase(c, draftRun(draftDoc(c, { family: other })));
        expect(failing(r), '演出の系統').toEqual(['fulfillment']);
      }
    },
  );
});
