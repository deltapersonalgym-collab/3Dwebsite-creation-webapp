import {
  applyOps,
  changedLeafPaths,
  sourceHash,
  translatableFields,
  type EditOp,
  type SiteDocument,
} from '@mirai/site-schema';
import { appendFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import { contractViolations, resolveEditContract, valueAt, type EditContract } from './contract';
import type { FieldKind } from './edit-request';
import { editIntent } from './intent';

/**
 * P1-A-004（5 回目）：守る値と、項目の中の具体的な項目の、構造と項目の組み合わせの試験。
 *
 * 守る値の性質は、契約の分類（protect の名前・変わったパスの分類）ではなく、操作を当てた後の文書で確かめる：
 * 「変えないように頼まれた項目の値（どの部品・どの言語でも）と、その値のある部品の有無・表示が変わった」⇔「契約の
 * 検査が守る値の違反を返す」。項目ごとの値の読み方は、この試験の中で契約のコードと別に書いた。
 *
 * 開発用の固定のサイト（M04 の照明の会社）に、画像（メインビジュアルの media・ロゴ）と韓国語の訳を足した文書と、この
 * 試験のために作った文だけを使う（判定の集合の課題は使わない）
 */

type Loc = 'ja' | 'en' | 'ko';
const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';
const CONTACT = 'pg_cont000001';
const HERO = 'sec_hero000001';
const FEAT = 'sec_feat000001';
const TEXT = 'sec_text000001';
const FORM = 'sec_form000001';
const ASSET = { assetId: '00000000-0000-4000-8000-000000000001' };
const ASSET2 = { assetId: '00000000-0000-4000-8000-000000000002' };
const TO_CONTACT = { type: 'page', pageId: CONTACT };

function testDoc(): SiteDocument {
  const doc = editFixtureDoc();
  const hero = doc.pages[0]!.sections.find((s) => s.id === HERO)!;
  (hero.props as Record<string, unknown>).media = ASSET;
  (doc.theme as Record<string, unknown>).logo = ASSET;
  doc.meta.languages = [{ lang: 'ko', publish: true }];
  doc.translations = {
    ko: Object.fromEntries(
      translatableFields(doc).map((f) => [
        f.key,
        {
          v: Array.isArray(f.value) ? f.value.map((x) => `KO ${x}`) : `KO ${f.value}`,
          s: 'approved' as const,
          h: sourceHash(f.value),
        },
      ]),
    ),
  };
  return doc;
}
const doc = testDoc();

// ---- 操作を当てた後の文書（変異） ----

type Kind =
  | 'leaf'
  | 'parent'
  | 'section-remove'
  | 'page-remove'
  | 'collection'
  | 'hide'
  | 'order'
  | 'other-component'
  | 'other-locale';
interface Mutation {
  name: string;
  kind: Kind;
  ops: EditOp[];
}
const upd = (pageId: string, sectionId: string, props: Record<string, unknown>): EditOp =>
  ({ op: 'update_section', pageId, sectionId, changes: { props } }) as EditOp;
const sectionOf = (d: SiteDocument, id: string) =>
  d.pages.flatMap((p) => p.sections).find((s) => s.id === id)!;
const propsOf = (id: string) => sectionOf(doc, id).props as Record<string, unknown>;
const featItems = propsOf(FEAT).items as { id: string }[];
const formFields = propsOf(FORM).fields as { id: string }[];
const ko = (key: string, v: string): EditOp =>
  ({
    op: 'set_translations',
    lang: 'ko',
    entries: { [key]: { v, s: 'approved', h: sourceHash(String(valueOfKey(key))) } },
  }) as EditOp;
const valueOfKey = (key: string) => translatableFields(doc).find((f) => f.key === key)?.value;

const MUTATIONS: Mutation[] = [
  { name: 'メインビジュアルの見出し', kind: 'leaf', ops: [upd(HOME, HERO, { heading: 'X' })] },
  { name: 'メインビジュアルの小見出し', kind: 'leaf', ops: [upd(HOME, HERO, { subheading: 'X' })] },
  {
    name: 'メインビジュアルのボタンの文言',
    kind: 'leaf',
    ops: [upd(HOME, HERO, { primaryCta: { label: 'X', action: TO_CONTACT } })],
  },
  {
    name: 'メインビジュアルのボタンのリンク先',
    kind: 'leaf',
    ops: [
      upd(HOME, HERO, {
        primaryCta: { label: '資料を請求', action: { type: 'page', pageId: PROD } },
      }),
    ],
  },
  {
    name: 'メインビジュアルのボタンを外す（親の項目の削除）',
    kind: 'parent',
    ops: [
      {
        op: 'update_section',
        pageId: HOME,
        sectionId: HERO,
        changes: {},
        unset: ['props.primaryCta'],
      } as EditOp,
    ],
  },
  { name: 'メインビジュアルの画像', kind: 'leaf', ops: [upd(HOME, HERO, { media: ASSET2 })] },
  {
    name: 'メインビジュアルを同じ id の別の部品に置き換え（親の置き換え）',
    kind: 'parent',
    ops: [
      { op: 'remove_section', pageId: HOME, sectionId: HERO } as EditOp,
      {
        op: 'add_section',
        pageId: HOME,
        index: 0,
        section: { id: HERO, type: 'hero', props: { heading: 'Y' } },
      } as EditOp,
    ],
  },
  {
    name: 'メインビジュアルの削除',
    kind: 'section-remove',
    ops: [{ op: 'remove_section', pageId: HOME, sectionId: HERO } as EditOp],
  },
  {
    name: 'メインビジュアルをスマホで隠す',
    kind: 'hide',
    ops: [
      {
        op: 'set_section_layout',
        pageId: HOME,
        sectionId: HERO,
        device: 'mobile',
        layout: { hidden: true },
      } as EditOp,
    ],
  },
  {
    name: '「私たちについて」を先頭に移す',
    kind: 'order',
    ops: [{ op: 'move_section', pageId: HOME, sectionId: TEXT, toIndex: 0 } as EditOp],
  },
  { name: '特長の見出し', kind: 'other-component', ops: [upd(HOME, FEAT, { heading: 'X' })] },
  {
    name: '特長の項目を足す',
    kind: 'collection',
    ops: [
      upd(HOME, FEAT, {
        items: [...featItems, { id: 'itm_feat000009', title: '新', body: '新しい特長' }],
      }),
    ],
  },
  {
    name: '特長の項目を消す',
    kind: 'collection',
    ops: [upd(HOME, FEAT, { items: featItems.slice(0, 1) })],
  },
  {
    name: '特長の項目の名前',
    kind: 'leaf',
    ops: [upd(HOME, FEAT, { items: featItems.map((x, i) => (i ? x : { ...x, title: 'X' })) })],
  },
  {
    name: '特長の削除',
    kind: 'section-remove',
    ops: [{ op: 'remove_section', pageId: HOME, sectionId: FEAT } as EditOp],
  },
  { name: '「私たちについて」の本文', kind: 'leaf', ops: [upd(HOME, TEXT, { body: 'X' })] },
  {
    name: '新しい部品を足す（既存は残す）',
    kind: 'collection',
    ops: [
      {
        op: 'add_section',
        pageId: HOME,
        section: { id: 'sec_new0000001', type: 'text', props: { heading: '新', body: '新' } },
      } as EditOp,
    ],
  },
  {
    name: '製品ページの削除（メニューの項目も外す）',
    kind: 'page-remove',
    ops: [
      {
        op: 'set_navigation',
        items: doc.navigation.items.filter((n) => n.pageId !== PROD),
      } as EditOp,
      { op: 'remove_page', pageId: PROD } as EditOp,
    ],
  },
  {
    name: 'トップの 3D の回転の速さ',
    kind: 'leaf',
    ops: [{ op: 'update_scene', pageId: HOME, changes: { motion: { rotateSpeed: 12 } } } as EditOp],
  },
  {
    name: 'トップの 3D を外す（親の置き換え）',
    kind: 'parent',
    ops: [{ op: 'set_scene', pageId: HOME, scene: null } as EditOp],
  },
  {
    name: 'メインカラー',
    kind: 'leaf',
    ops: [{ op: 'update_theme', changes: { colors: { primary: '#000000' } } } as EditOp],
  },
  {
    name: 'ロゴ',
    kind: 'leaf',
    ops: [{ op: 'update_theme', changes: { logo: ASSET2 } } as EditOp],
  },
  {
    name: 'メニューの項目を消す',
    kind: 'collection',
    ops: [{ op: 'set_navigation', items: doc.navigation.items.slice(0, 2) } as EditOp],
  },
  {
    name: 'メニューの名前',
    kind: 'leaf',
    ops: [
      {
        op: 'set_navigation',
        items: doc.navigation.items.map((n, i) => (i ? n : { ...n, label: 'X' })),
      } as EditOp,
    ],
  },
  {
    name: 'トップのページのタイトル',
    kind: 'leaf',
    ops: [{ op: 'update_page', pageId: HOME, changes: { title: 'X' } } as EditOp],
  },
  {
    name: 'フォームの送信後の文',
    kind: 'leaf',
    ops: [upd(CONTACT, FORM, { successMessage: 'Thank you for your interest.' })],
  },
  {
    name: 'フォームの入力欄を足す',
    kind: 'collection',
    ops: [
      upd(CONTACT, FORM, {
        fields: [
          ...formFields,
          { id: 'fld_tel0000001', name: 'tel', label: '電話', type: 'tel', required: false },
        ],
      }),
    ],
  },
  {
    name: 'フォームの送信ボタンの文言',
    kind: 'leaf',
    ops: [upd(CONTACT, FORM, { submitLabel: 'X' })],
  },
  {
    name: 'フォームの削除',
    kind: 'section-remove',
    ops: [{ op: 'remove_section', pageId: CONTACT, sectionId: FORM } as EditOp],
  },
  {
    name: '韓国語の訳：メインビジュアルの見出し',
    kind: 'other-locale',
    ops: [ko(`section:${HERO}.props.heading`, '새 제목')],
  },
  {
    name: '韓国語の訳：メインビジュアルのボタンの文言',
    kind: 'other-locale',
    ops: [ko(`section:${HERO}.props.primaryCta.label`, '새 버튼')],
  },
  {
    name: '韓国語の訳：メニューの名前',
    kind: 'other-locale',
    ops: [ko('nav:nav_home000001.label', '새 메뉴')],
  },
  {
    name: '韓国語の訳：3D の代替テキスト',
    kind: 'other-locale',
    ops: [ko(`scene:${HOME}.alt`, '새 3D')],
  },
  {
    name: '韓国語の訳：フォームの送信後の文',
    kind: 'other-locale',
    ops: [ko(`section:${FORM}.props.successMessage`, '감사합니다')],
  },
];

const applied = new Map<string, SiteDocument>();
function after(m: Mutation): SiteDocument {
  let d = applied.get(m.name);
  if (!d) applied.set(m.name, (d = applyOps(doc, m.ops).document));
  return d;
}

// ---- 項目ごとの値の読み方（契約のコードと別に書く） ----

/** 文書の値（ids：元の文書にある部品。新しく足した部品は数えない：既存の値を守る） */
type Read = (d: SiteDocument, ids: Set<string>) => unknown;
const sections = (d: SiteDocument) =>
  d.pages.flatMap((p) => p.sections.map((s) => ({ page: p, s })));
const hidden = (s: {
  layout?: { desktop?: { hidden?: boolean }; mobile?: { hidden?: boolean } };
}) => [!!s.layout?.desktop?.hidden, !!s.layout?.mobile?.hidden];
/** 部品ごとの値（値のある部品は、その表示も） */
const perSection =
  (pick: (props: Record<string, unknown>, type: string) => unknown): Read =>
  (d, ids) =>
    Object.fromEntries(
      sections(d)
        .filter(({ s }) => ids.has(s.id))
        .map(({ s }) => [s.id, pick(s.props as Record<string, unknown>, s.type)] as const)
        .filter(
          ([, v]) => v !== undefined && !(Array.isArray(v) && v.every((x) => x === undefined)),
        )
        .map(([id, v]) => [id, { v, hidden: hidden(sectionOf(d, id) as never) }]),
    );
/** 言語別の訳のうち、キーが合うもの */
const translationsOf =
  (match: (key: string) => boolean): Read =>
  (d) =>
    Object.fromEntries(
      Object.entries(d.translations ?? {}).map(([lang, t]) => [
        lang,
        Object.fromEntries(Object.entries(t ?? {}).filter(([k]) => match(k))),
      ]),
    );
const both =
  (...reads: Read[]): Read =>
  (d, ids) =>
    reads.map((r) => r(d, ids));
const CTA = ['primaryCta', 'secondaryCta', 'primary', 'secondary'];
const ctaPart = (props: Record<string, unknown>, part: 'label' | 'action') => {
  const xs = CTA.map((k) => (props[k] as Record<string, unknown> | undefined)?.[part]);
  return xs.some((x) => x !== undefined) ? xs : undefined;
};
const IMAGE = /image|media|photo|picture|logo|icon|video|background/i;
const imagesOf = (props: Record<string, unknown>) => {
  const top = Object.keys(props)
    .filter((k) => IMAGE.test(k))
    .map((k) => [k, props[k]]);
  const inner = ['items', 'rows'].flatMap((l) =>
    (Array.isArray(props[l]) ? (props[l] as Record<string, unknown>[]) : []).flatMap((x) =>
      Object.keys(x)
        .filter((k) => IMAGE.test(k))
        .map((k) => [`${l}.${String(x.id)}.${k}`, x[k]]),
    ),
  );
  return top.length || inner.length ? [...top, ...inner] : undefined;
};
const FORM_KEYS = ['fields', 'purpose', 'submitLabel', 'successMessage'];
const keyIn = (key: string, re: RegExp) => re.test(key);

interface Category {
  field: FieldKind | 'features';
  words: Record<Loc, string>;
  read: Read;
  /** 並び（残った部品の相対の順）も守る */
  order?: boolean;
  /** 壊す変異に、必ず含まれる種類 */
  mustBreak: Kind[];
}
const CATEGORIES: Category[] = [
  {
    field: 'heading',
    words: { en: 'heading', ja: '見出し', ko: '제목' },
    read: both(
      perSection((p) => p.heading),
      translationsOf((k) => keyIn(k, /\.props\.heading$/)),
    ),
    mustBreak: [
      'leaf',
      'parent',
      'section-remove',
      'page-remove',
      'hide',
      'other-component',
      'other-locale',
    ],
  },
  {
    field: 'subheading',
    words: { en: 'subheading', ja: '小見出し', ko: '부제목' },
    read: both(
      perSection((p) => p.subheading),
      translationsOf((k) => keyIn(k, /\.props\.subheading$/)),
    ),
    mustBreak: ['leaf', 'parent', 'section-remove', 'hide'],
  },
  {
    field: 'body',
    words: { en: 'body text', ja: '本文', ko: '본문' },
    read: both(
      perSection((p) => [p.body, p.subheading]),
      translationsOf((k) => keyIn(k, /\.props\.(?:body|subheading)$/)),
    ),
    mustBreak: ['leaf', 'parent', 'section-remove', 'hide'],
  },
  {
    field: 'ctaLabel',
    words: { en: 'button label', ja: 'ボタンの文言', ko: '버튼 문구' },
    read: both(
      perSection((p, t) => {
        const labels = ctaPart(p, 'label');
        return t === 'contact_form' ? [labels, p.submitLabel] : labels;
      }),
      translationsOf((k) =>
        keyIn(
          k,
          /\.props\.(?:primaryCta|secondaryCta|primary|secondary)\.label$|\.props\.submitLabel$/,
        ),
      ),
    ),
    mustBreak: ['leaf', 'parent', 'section-remove', 'page-remove', 'hide', 'other-locale'],
  },
  {
    field: 'ctaAction',
    words: { en: 'button link', ja: 'ボタンのリンク先', ko: '버튼 링크' },
    read: perSection((p) => ctaPart(p, 'action')),
    mustBreak: ['leaf', 'parent', 'section-remove', 'page-remove', 'hide'],
  },
  {
    field: 'items',
    words: { en: 'items', ja: '項目', ko: '항목' },
    read: both(
      perSection((p) =>
        p.items !== undefined || p.rows !== undefined ? [p.items, p.rows] : undefined,
      ),
      translationsOf((k) => keyIn(k, /\.props\.(?:items|rows)\[/)),
    ),
    mustBreak: ['leaf', 'collection', 'section-remove', 'page-remove'],
  },
  {
    field: 'image',
    words: { en: 'images', ja: '画像', ko: '이미지' },
    read: both(
      perSection((p) => imagesOf(p)),
      (d) => [
        (d.theme as Record<string, unknown>).logo,
        d.pages.filter((p) => p.scene?.fallbackImage).map((p) => [p.id, p.scene!.fallbackImage]),
      ],
    ),
    mustBreak: ['leaf', 'parent', 'section-remove', 'hide'],
  },
  {
    field: 'theme',
    words: { en: 'colors', ja: '色', ko: '색상' },
    read: (d) => d.theme,
    mustBreak: ['leaf'],
  },
  {
    field: 'layout',
    words: { en: 'layout', ja: 'レイアウト', ko: '레이아웃' },
    read: perSection(() => undefined),
    order: true,
    mustBreak: ['order', 'hide'],
  },
  {
    field: 'scene',
    words: { en: '3D scene', ja: '3D', ko: '3D 연출' },
    read: both(
      (d) => d.pages.map((p) => [p.id, p.scene ?? null]),
      translationsOf((k) => k.startsWith('scene:')),
    ),
    mustBreak: ['leaf', 'parent', 'page-remove', 'other-locale'],
  },
  {
    field: 'form',
    words: { en: 'form', ja: 'フォーム', ko: '양식' },
    read: both(
      perSection((p, t) => (t === 'contact_form' ? FORM_KEYS.map((k) => p[k]) : undefined)),
      translationsOf((k) =>
        keyIn(k, new RegExp(`^section:${FORM}\\.props\\.(?:fields\\[|submitLabel|successMessage)`)),
      ),
    ),
    mustBreak: ['leaf', 'collection', 'section-remove', 'other-locale'],
  },
  {
    field: 'pageTitle',
    words: { en: 'page titles', ja: 'ページのタイトル', ko: '페이지 제목' },
    read: both(
      (d) => d.pages.map((p) => [p.id, p.title]),
      translationsOf((k) => keyIn(k, /^page:.*\.title$/)),
    ),
    mustBreak: ['leaf', 'page-remove'],
  },
  {
    field: 'navigation',
    words: { en: 'menu', ja: 'メニュー', ko: '메뉴' },
    read: both(
      (d) => d.navigation,
      translationsOf((k) => k.startsWith('nav:')),
    ),
    mustBreak: ['leaf', 'collection', 'page-remove', 'other-locale'],
  },
  {
    field: 'features',
    words: { en: 'features section', ja: '特長', ko: '특징' },
    read: both(
      (d) =>
        sections(d)
          .filter(({ s }) => s.type === 'features')
          .map(({ s }) => s),
      translationsOf((k) => k.startsWith(`section:${FEAT}.`)),
    ),
    mustBreak: ['leaf', 'collection', 'section-remove', 'other-component'],
  },
];

/** 残った部品の相対の順（ページごと） */
const orderOf = (d: SiteDocument) =>
  d.pages.map((p) => [p.id, p.sections.map((s) => s.id)] as const);
function orderChanged(before: SiteDocument, a: SiteDocument): boolean {
  const now = new Map(orderOf(a));
  return orderOf(before).some(([id, ids]) => {
    const later = now.get(id);
    if (!later) return false;
    return (
      ids.filter((x) => later.includes(x)).join('\n') !==
      later.filter((x) => ids.includes(x)).join('\n')
    );
  });
}
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x as object)
            .sort()
            .map((k) => [k, (x as Record<string, unknown>)[k]]),
        )
      : x,
  );
function valueChanged(c: Category, before: SiteDocument, a: SiteDocument): boolean {
  if (c.order && orderChanged(before, a)) return true;
  // 並びを守る項目（レイアウト）は、部品ごとの layout の値と表示
  if (c.field === 'layout')
    return (
      stable(
        sections(before)
          .map(({ s }) => [s.id, s.layout ?? null])
          .filter(([id]) => sections(a).some((x) => x.s.id === id)),
      ) !==
      stable(
        sections(a)
          .map(({ s }) => [s.id, s.layout ?? null])
          .filter(([id]) => sections(before).some((x) => x.s.id === id)),
      )
    );
  const ids = new Set(sections(before).map(({ s }) => s.id));
  return stable(c.read(before, ids)) !== stable(c.read(a, ids));
}

// ---- 守る指示の言い方 ----

const koTopic = (w: string) => {
  const last = w.charCodeAt(w.length - 1);
  return w + (last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 ? '은' : '는');
};
const TEMPLATES: Record<Loc, ((w: string) => string)[]> = {
  en: [
    (w) => `Keep the ${w} unchanged and redesign everything else.`,
    (w) => `Change everything except the ${w}.`,
    (w) => `Don't touch the ${w}; update the rest of the site.`,
  ],
  ja: [
    (w) => `${w}は変えないで、ほかは自由に変えてください。`,
    (w) => `${w}以外を全部変えて。`,
    (w) => `${w}はそのままにして、残りを作り直してください。`,
  ],
  ko: [
    (w) => `${koTopic(w)} 그대로 두고 나머지는 바꿔 주세요.`,
    (w) => `${w} 말고 전부 바꿔 주세요.`,
    (w) => `${koTopic(w)} 수정 금지입니다. 다른 부분은 새로 만들어 주세요.`,
  ],
};
const keepOf = (c: Category): FieldKind[] => (c.field === 'features' ? [] : [c.field]);

function contractFor(text: string, loc: Loc): EditContract {
  const r = resolveEditContract(editIntent(text), {
    userScope: null,
    allowedPaths: null,
    focus: ['site'],
    doc,
    responseLocale: loc,
    contentLocale: 'ja',
  });
  if ('question' in r) throw new Error(`契約が決まらない（${r.reason}）：${text}`);
  return r.contract;
}

const rows: Record<string, unknown>[] = [];
afterAll(() => {
  const out = process.env.P1_EVIDENCE_OUT;
  if (!out) return;
  for (const r of rows) appendFileSync(out, `${JSON.stringify(r)}\n`);
});

describe('P1-A-004（5 回目）：守る値（構造と項目の組み合わせ。操作を当てた後の文書で確かめる）', () => {
  it('変異はすべて当てられ、文書を変える', () => {
    for (const m of MUTATIONS) expect(changedLeafPaths(doc, after(m)), m.name).not.toEqual([]);
  });

  const cases = CATEGORIES.flatMap((c) =>
    (['en', 'ja', 'ko'] as const).flatMap((loc) =>
      TEMPLATES[loc].map((t) => ({ c, loc, text: t(c.words[loc]) })),
    ),
  );

  it.each(cases.map((x) => [x.c.field, x.loc, x.text, x] as const))(
    '%s（%s）「%s」：守る値が変わった ⇔ 契約の違反（壊す変異を見逃さず、壊さない変異は通す）',
    (_f, _loc, _t, x) => {
      const contract = contractFor(x.text, x.loc);
      // 守る指示は、範囲を狭めない契約（全体の変更）でも、守る値として決まる
      expect(contract.protect).toEqual(expect.arrayContaining(keepOf(x.c)));
      if (x.c.field === 'features') expect(contract.protectSections).toEqual([FEAT]);
      const broken = new Set<Kind>();
      const mismatches: string[] = [];
      for (const m of MUTATIONS) {
        const a = after(m);
        const changed = valueChanged(x.c, doc, a);
        const flagged = contractViolations(contract, doc, a).some((i) => i.kind === 'protected');
        if (changed) broken.add(m.kind);
        if (changed !== flagged) mismatches.push(`${m.name}：値の変化 ${changed}・違反 ${flagged}`);
        rows.push({
          category: x.c.field,
          lang: x.loc,
          instruction: x.text,
          mutation: m.name,
          kind: m.kind,
          protectedValueChanged: changed,
          contractProtectedViolation: flagged,
        });
      }
      expect(mismatches).toEqual([]);
      // 項目ごとに、葉の変更だけでなく、親の置き換え・部品やページの削除・並び・隠す・ほかの部品・ほかの言語で壊す変異がある
      for (const k of x.c.mustBreak) expect([...broken], k).toContain(k);
    },
  );
});

// 変えるとも変えないとも読めない名指し（聖域・大事など、否定でも変える言葉でもない述語）
const UNCLEAR: Record<Loc, ((w: string) => string)[]> = {
  en: [
    (w) => `Redesign everything. The ${w} is sacred.`,
    (w) => `Refresh the whole site; the ${w} matters a lot to us.`,
  ],
  ja: [(w) => `全体を作り直して。${w}は聖域です。`, (w) => `全部いい感じにして。${w}は大事です。`],
  ko: [
    (w) => `전체를 새로 만들어 주세요. ${koTopic(w)} 성역입니다.`,
    (w) => `전부 바꿔 주세요. ${koTopic(w)} 중요해요.`,
  ],
};

describe('P1-A-004（5 回目）：向きの読めない名指しは、その項目を変えてよい根拠にしない', () => {
  const cases = CATEGORIES.flatMap((c) =>
    (['en', 'ja', 'ko'] as const).flatMap((loc) =>
      UNCLEAR[loc].map((t) => ({ c, loc, text: t(c.words[loc]) })),
    ),
  );
  it.each(cases.map((x) => [x.c.field, x.loc, x.text, x] as const))(
    '%s（%s）「%s」：確かめる、または、その項目の値を変える変異をすべて違反にする契約',
    (_f, _loc, _t, x) => {
      const r = resolveEditContract(editIntent(x.text), {
        userScope: null,
        allowedPaths: null,
        focus: ['site'],
        doc,
        responseLocale: x.loc,
        contentLocale: 'ja',
      });
      if ('question' in r) {
        expect(r.question.length).toBeGreaterThan(0);
        rows.push({
          category: x.c.field,
          lang: x.loc,
          instruction: x.text,
          unclear: 'ask',
          reason: r.reason,
        });
        return;
      }
      const accepted = MUTATIONS.filter((m) => {
        const a = after(m);
        return valueChanged(x.c, doc, a) && contractViolations(r.contract, doc, a).length === 0;
      }).map((m) => m.name);
      rows.push({
        category: x.c.field,
        lang: x.loc,
        instruction: x.text,
        unclear: 'contract',
        accepted,
      });
      expect(accepted).toEqual([]);
    },
  );

  it('名指しした項目の外を変える依頼は、その依頼の項目だけ（読めない名指しの項目は変えてよい範囲に入らない）', () => {
    const r = resolveEditContract(
      editIntent('Change the heading to "New Light". The button is sacred.'),
      {
        userScope: [`page:${HOME}`],
        allowedPaths: null,
        focus: [`page:${HOME}`],
        doc,
        responseLocale: 'en',
        contentLocale: 'ja',
      },
    );
    expect('contract' in r && r.contract.permit).toEqual([
      `pages[${HOME}].sections[${HERO}].props.heading`,
    ]);
  });

  it('読めない名指しの項目が、変えてよい部品の中にあれば確かめる', () => {
    const r = resolveEditContract(
      editIntent('Make the hero section brighter. The button is sacred.'),
      {
        userScope: [`section:${HERO}`],
        allowedPaths: null,
        focus: [`section:${HERO}`],
        doc,
        responseLocale: 'en',
        contentLocale: 'ja',
      },
    );
    expect('question' in r && r.reason).toMatch(/^unresolved/);
  });
});

describe('P1-A-004（5 回目）：限定した依頼で、変える項目が決まらなければ確かめる（範囲を狭めない契約にしない）', () => {
  const ASK: [string, Loc, string][] = [
    ['Only make it brighter', 'en', 'unresolved_exclusive'],
    ['Just make it pop.', 'en', 'unresolved_exclusive'],
    ['明るくするだけでいいです', 'ja', 'unresolved_exclusive'],
    ['少しだけ良くして', 'ja', 'unresolved_exclusive'],
    ['밝게만 해 주세요', 'ko', 'unresolved_exclusive'],
    ['조금만 고쳐 주세요', 'ko', 'unresolved_exclusive'],
    ['Change only the 3D glow', 'en', 'subfield_unresolved'],
    ['3Dの光り方だけ変えて', 'ja', 'subfield_unresolved'],
    ['3D 빛만 바꿔 주세요', 'ko', 'subfield_unresolved'],
    ['Only change the item titles', 'en', 'subfield_unresolved'],
    ['Keep the price unchanged and change the heading to "New Light"', 'en', 'protect_unsupported'],
    ['価格は変えないで、見出しを「新しい光」にして', 'ja', 'protect_unsupported'],
    ['Change the submit button label to "Send", keep the form unchanged', 'en', 'protect_conflict'],
    ['見出しは変えないで、「私たちについて」の部品を削除して', 'ja', 'protect_conflict'],
  ];
  it.each(ASK)('「%s」（%s）→ %s', (text, loc, reason) => {
    const scope = /3D|item|項目/i.test(text)
      ? `page:${PROD}`
      : text.includes('form')
        ? `page:${CONTACT}`
        : `page:${HOME}`;
    const r = resolveEditContract(editIntent(text), {
      userScope: [scope],
      allowedPaths: null,
      focus: [scope],
      doc,
      responseLocale: loc,
      contentLocale: 'ja',
    });
    expect('question' in r && r.reason).toBe(reason);
  });

  it('限定の言葉のない、本当に広い依頼は、範囲を狭めない契約のまま（守る値は検査する）', () => {
    for (const [text, loc] of [
      ['いい感じにして', 'ja'],
      ['Make the whole page feel more premium', 'en'],
      ['전체적으로 세련되게 바꿔 주세요', 'ko'],
    ] as const) {
      const r = resolveEditContract(editIntent(text), {
        userScope: [`page:${HOME}`],
        allowedPaths: null,
        focus: [`page:${HOME}`],
        doc,
        responseLocale: loc,
        contentLocale: 'ja',
      });
      expect('contract' in r && r.contract.kind, text).toBe('open');
    }
  });
});

describe('P1-A-004（5 回目）：項目の中の具体的な項目（3D・色・フォント・フォーム）は、その項目だけ', () => {
  type Nested = {
    text: string;
    loc: Loc;
    scope: string;
    permit: string[];
    /** 頼まれた具体的な項目の変更（通る） */
    right: EditOp[];
    /** 同じ項目の中の、頼まれていない兄弟の項目の変更（通らない） */
    sibling: EditOp[];
  };
  const scene = (changes: Record<string, unknown>, pageId = PROD): EditOp[] => [
    { op: 'update_scene', pageId, changes } as EditOp,
  ];
  const theme = (changes: Record<string, unknown>): EditOp[] => [
    { op: 'update_theme', changes } as EditOp,
  ];
  const S = (p: string) => `pages[${PROD}].scene.${p}`;
  const NESTED: Nested[] = [
    ...(
      [
        ['Change only the 3D rotation speed', 'en'],
        ['3Dの回転の速さだけ変えて', 'ja'],
        ['3D 회전 속도만 바꿔 주세요', 'ko'],
        ['Make the 3D spin slower, nothing else', 'en'],
        ['3Dの回転だけ遅くして', 'ja'],
      ] as const
    ).map(([text, loc]) => ({
      text,
      loc,
      scope: `page:${PROD}`,
      permit: [S('motion.rotateSpeed')],
      right: scene({ motion: { rotateSpeed: 3 } }),
      sibling: scene({ motion: { rotateSpeed: 3 }, camera: { distance: 8 } }),
    })),
    ...(
      [
        ['Only move the 3D camera closer', 'en'],
        ['カメラの距離だけ変えて', 'ja'],
        ['카메라 거리만 바꿔 주세요', 'ko'],
      ] as const
    ).map(([text, loc]) => ({
      text,
      loc,
      scope: `page:${PROD}`,
      permit: [S('camera.distance'), S('mobile.distance')],
      right: scene({ camera: { distance: 3 } }),
      sibling: scene({ camera: { distance: 3, fov: 50 } }),
    })),
    ...(
      [
        ['Only make the 3D lighting brighter', 'en'],
        ['3Dの照明の明るさだけ上げて', 'ja'],
        ['3D 조명 밝기만 올려 주세요', 'ko'],
      ] as const
    ).map(([text, loc]) => ({
      text,
      loc,
      scope: `page:${PROD}`,
      permit: [S('lighting.intensity')],
      right: scene({ lighting: { intensity: 1.6 } }),
      sibling: scene({ lighting: { intensity: 1.6, preset: 'warm' } }),
    })),
    ...(
      [
        ['Change only the heading font', 'en'],
        ['見出しのフォントだけ変えて', 'ja'],
        ['제목 글꼴만 바꿔 주세요', 'ko'],
      ] as const
    ).map(([text, loc]) => ({
      text,
      loc,
      scope: 'site',
      permit: ['theme.typography.headingFont'],
      right: theme({ typography: { headingFont: 'mincho' } }),
      sibling: theme({ typography: { headingFont: 'mincho' }, colors: { primary: '#000000' } }),
    })),
    ...(
      [
        ['Change only the background color', 'en'],
        ['背景色だけ変えて', 'ja'],
        ['배경색만 바꿔 주세요', 'ko'],
      ] as const
    ).map(([text, loc]) => ({
      text,
      loc,
      scope: 'site',
      permit: ['theme.colors.background'],
      right: theme({ colors: { background: '#fafafa' } }),
      sibling: theme({ colors: { background: '#fafafa', primary: '#000000' } }),
    })),
    ...(
      [
        ['Change only the success message to "Thanks!"', 'en'],
        ['送信後の文だけ「Thanks!」に変えて', 'ja'],
        ['완료 메시지만 "Thanks!"로 바꿔 주세요', 'ko'],
      ] as const
    ).map(([text, loc]) => ({
      text,
      loc,
      scope: `page:${CONTACT}`,
      permit: [`pages[${CONTACT}].sections[${FORM}].props.successMessage`],
      right: [upd(CONTACT, FORM, { successMessage: 'Thanks!' })],
      sibling: [upd(CONTACT, FORM, { successMessage: 'Thanks!', submitLabel: 'Go' })],
    })),
  ];
  it.each(NESTED.map((n) => [n.text, n] as const))('「%s」', (_t, n) => {
    const r = resolveEditContract(editIntent(n.text), {
      userScope: [n.scope],
      allowedPaths: null,
      focus: [n.scope],
      doc,
      responseLocale: n.loc,
      contentLocale: 'ja',
    });
    if ('question' in r) throw new Error(`${r.reason}: ${r.question}`);
    expect([...r.contract.permit!].sort()).toEqual([...n.permit].sort());
    expect(contractViolations(r.contract, doc, applyOps(doc, n.right).document)).toEqual([]);
    const issues = contractViolations(r.contract, doc, applyOps(doc, n.sibling).document);
    expect(issues.map((i) => i.kind)).toContain('outside');
  });

  it('総称だけの 3D の依頼（限定しない）は、3D 全体（親の項目）のまま', () => {
    const r = resolveEditContract(editIntent('Make the 3D more dramatic'), {
      userScope: [`page:${PROD}`],
      allowedPaths: null,
      focus: [`page:${PROD}`],
      doc,
      responseLocale: 'en',
      contentLocale: 'ja',
    });
    expect('contract' in r && r.contract.permit).toEqual([`pages[${PROD}].scene`]);
  });
});

describe('P1-A-004（5 回目）：限定した並び・表示の依頼は、名指しした部品だけ（範囲のすべての部品の表示で代えない）', () => {
  const resolve = (text: string, scope: string, loc: Loc) =>
    resolveEditContract(editIntent(text), {
      userScope: scope === 'site' ? null : [scope],
      allowedPaths: null,
      focus: [scope],
      doc,
      responseLocale: loc,
      contentLocale: 'ja',
    });
  it.each([
    ['Change only the order of the feature items', `page:${HOME}`, 'en'],
    ['並びだけ変えて', 'site', 'ja'],
    ['배치만 바꿔 주세요', `page:${HOME}`, 'ko'],
  ] as const)('「%s」（%s）：部品が 1 つに決まらなければ確かめる', (text, scope, loc) => {
    const r = resolve(text, scope, loc);
    expect('question' in r && r.reason).toBe('ambiguous_target');
  });
  it('「メニューの並びだけ変えて」（site）：メニューの項目の並べ替えだけ（7 回目：メニューの並びはメニューの持ち物と読む）', () => {
    const r = resolve('メニューの並びだけ変えて', 'site', 'ja');
    if (!('contract' in r)) throw new Error('契約が決まらない');
    expect(r.contract.permit).toEqual([]);
    expect(r.contract.membership).toEqual([{ path: 'navigation.items[]', mode: 'reorder' }]);
    const swapped = structuredClone(doc);
    swapped.navigation.items.reverse();
    expect(contractViolations(r.contract, doc, swapped)).toEqual([]);
    const renamed = structuredClone(swapped);
    renamed.navigation.items[0]!.label = '別の名前';
    expect(contractViolations(r.contract, doc, renamed)).not.toEqual([]);
    const dropped = structuredClone(doc);
    dropped.navigation.items.pop();
    expect(contractViolations(r.contract, doc, dropped)).not.toEqual([]);
    const sectionMoved = applyOps(doc, [
      {
        op: 'set_section_layout',
        pageId: HOME,
        sectionId: HERO,
        device: 'mobile',
        layout: { order: 3 },
      },
    ] as EditOp[]).document;
    expect(contractViolations(r.contract, doc, sectionMoved)).not.toEqual([]);
  });
  it('名指しした部品の並び・表示だけ（ほかの部品の表示は外）', () => {
    const r = resolve('Change only the layout of the features section', `page:${HOME}`, 'en');
    if (!('contract' in r)) throw new Error('契約が決まらない');
    // 6 回目：部品の並び・表示の葉（両方の端末）と、その部品だけを動かす並べ替え（ほかの部品の相対の順は守る）
    expect(r.contract.permit).toEqual([
      `pages[${HOME}].sections[${FEAT}].layout.mobile.order`,
      `pages[${HOME}].sections[${FEAT}].layout.mobile.hidden`,
      `pages[${HOME}].sections[${FEAT}].layout.desktop.order`,
      `pages[${HOME}].sections[${FEAT}].layout.desktop.hidden`,
    ]);
    expect(r.contract.membership).toEqual([
      { path: `pages[${HOME}].sections[]`, mode: 'reorder', ids: [FEAT] },
    ]);
    const other = applyOps(doc, [
      {
        op: 'set_section_layout',
        pageId: HOME,
        sectionId: HERO,
        device: 'mobile',
        layout: { hidden: true },
      },
    ] as EditOp[]).document;
    expect(contractViolations(r.contract, doc, other).map((v) => v.kind)).toContain('outside');
  });
  it('限定しない並びの依頼は、選んだページの部品の並び・表示（構造の変更の対照）', () => {
    const r = resolve('並びを変えて', `page:${HOME}`, 'ja');
    // 6 回目：順番の葉（両方の端末）と、対象を決めない並べ替え（限定しない依頼なので、どの部品も動かせる）
    expect('contract' in r && r.contract.permit).toEqual(
      [HERO, FEAT, TEXT].flatMap((id) => [
        `pages[${HOME}].sections[${id}].layout.mobile.order`,
        `pages[${HOME}].sections[${id}].layout.desktop.order`,
      ]),
    );
    expect('contract' in r && r.contract.membership).toEqual([
      { path: `pages[${HOME}].sections[]`, mode: 'reorder' },
    ]);
  });
});

describe('P1-A-004（5 回目）：新しい文言は 1 つに決める（違う値・一部の値を成功にしない）', () => {
  const heading = (v: string) => applyOps(doc, [upd(HOME, HERO, { heading: v })]).document;
  const resolveText = (text: string, loc: Loc) =>
    resolveEditContract(editIntent(text), {
      userScope: [`page:${HOME}`],
      allowedPaths: null,
      focus: [`page:${HOME}`],
      doc,
      responseLocale: loc,
      contentLocale: loc === 'ja' ? 'ja' : loc,
    });
  type Lit = { text: string; loc: Loc; value: string; wrong: string[] };
  const LITS: Lit[] = [
    {
      text: 'Change only the heading to Design and Color',
      loc: 'en',
      value: 'Design and Color',
      wrong: ['Design', 'Color', 'Design & Color'],
    },
    {
      text: 'Change the heading to Design and Color. Nothing else should change.',
      loc: 'en',
      value: 'Design and Color',
      wrong: ['Design'],
    },
    {
      text: 'Change the heading to "Design and Color"',
      loc: 'en',
      value: 'Design and Color',
      wrong: ['Design'],
    },
    {
      text: 'Change only the heading to New Light',
      loc: 'en',
      value: 'New Light',
      wrong: ['New', 'New Lights'],
    },
    {
      text: '見出しだけ「光と色のデザイン」に変えて',
      loc: 'ja',
      value: '光と色のデザイン',
      wrong: ['光のデザイン'],
    },
    {
      text: '제목만 "빛과 색의 디자인"으로 바꿔 주세요',
      loc: 'ko',
      value: '빛과 색의 디자인',
      wrong: ['빛의 디자인'],
    },
  ];
  it.each(LITS.map((l) => [l.text, l] as const))('「%s」：文言どおりだけ通す', (_t, l) => {
    const r = resolveText(l.text, l.loc);
    if ('question' in r) throw new Error(`${r.reason}: ${r.question}`);
    expect(r.contract.literals.map((x) => x.values)).toEqual([[l.value]]);
    expect(contractViolations(r.contract, doc, heading(l.value))).toEqual([]);
    for (const w of l.wrong)
      expect(
        contractViolations(r.contract, doc, heading(w)).map((i) => i.kind),
        w,
      ).toContain('literal');
  });

  it.each([
    ['Change the heading to Design and Color', 'en'],
    ['Change only the heading to Design and the color', 'en'],
    ['Change the button label to Shop and Design', 'en'],
  ] as const)('「%s」：区切りが 2 通りに読めれば確かめる（推論しない）', (text, loc) => {
    const r = resolveText(text, loc);
    expect('question' in r && r.reason).toBe('ambiguous_literal');
    expect('question' in r && r.question).toMatch(/quotes/);
  });
});

describe('P1-A-004（5 回目）：守る値は、変えてよい項目の指定（allowedPaths）の中でも守る', () => {
  it('指定に見出しが入っていても、見出しを守る依頼なら見出しの変更は通さない（ほかの指定の項目は通す）', () => {
    const r = resolveEditContract(
      editIntent('Keep the heading unchanged and update the subheading to "New"'),
      {
        userScope: [`section:${HERO}`],
        allowedPaths: ['props.heading', 'props.subheading'],
        focus: [`section:${HERO}`],
        doc,
        responseLocale: 'en',
        contentLocale: 'ja',
      },
    );
    if ('question' in r) throw new Error(r.question);
    expect(r.contract.permit).toEqual([`pages[${HOME}].sections[${HERO}].props.subheading`]);
    const both = applyOps(doc, [upd(HOME, HERO, { heading: 'X', subheading: 'New' })]).document;
    expect(contractViolations(r.contract, doc, both).map((i) => i.kind)).toContain('protected');
    const ok = applyOps(doc, [upd(HOME, HERO, { subheading: 'New' })]).document;
    expect(contractViolations(r.contract, doc, ok)).toEqual([]);
    // 守る値は、部品の削除でも消させない
    const removed = applyOps(doc, [
      { op: 'remove_section', pageId: HOME, sectionId: HERO } as EditOp,
    ]).document;
    expect(
      contractViolations(r.contract, doc, removed).some(
        (i) => i.kind === 'protected' && valueAt(doc, i.path) !== undefined,
      ),
    ).toBe(true);
  });
});
