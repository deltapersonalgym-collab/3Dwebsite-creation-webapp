import { type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import {
  contractViolations,
  createBindingLost,
  mergeContracts,
  obligationConflict,
  resolveEditContract,
  type CreateSpec,
  type EditContract,
  type Membership,
} from './contract';
import { editIntent } from './intent';

/**
 * P1-A-004（9 回目）：契約の項目ごとの有限の表と、合成・絞り込み・最後の検査の不変条件。
 *
 * 依頼の文を数え上げるのではなく、契約（EditContract・CreateSpec・Membership）の項目の有限の一覧を境界にする。項目ごとに、
 * 合成（mergeContracts）・絞り込み（画面の範囲・allowedPaths）・最後の検査（contractViolations）の扱いを表に書き、
 * 表と実際の契約の項目が一致すること（新しい項目を、扱いを決めずに足せないこと）と、扱いどおりに動くことを確かめる。
 *
 * 不変条件（監査の D の 1〜7）：
 * 1. 別々に頼まれた操作の義務は「かつ」（増減・付け外しの組は節ごと）
 * 2. 同じ要素の決まりは結び付いたまま（足す要素ごとの種類・文言・行き先・位置。保てなければ確かめる）
 * 3. 変えてよいパス（permit）は、付け外し・顔ぶれ・守る値・禁止の決まりより弱い
 * 4. 最初の節の引き継ぎ・重複の除き・Map の上書きで決まりを落とさない
 * 5. 絞り込みで頼まれた操作を黙って捨てない（確かめる）
 * 6. 食い違う・表せない・決まらない決まりは確かめる
 * 7. 実行の義務は、最後の文書で確かめる（もう満たしている決まりは、動かさなくても満たす）
 *
 * 開発用の固定のサイトと、この試験のために作った契約・文だけを使う（判定の集合の課題は使わない）
 */

const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';
const HERO = 'sec_hero000001';
const FEAT = 'sec_feat000001';
const TEXT = 'sec_text000001';
const heroPath = `pages[${HOME}].sections[${HERO}]`;

type Rule = { merge: string; refine: string; validate: string };

/** 契約の項目ごとの扱い（型で全項目を要求する。実際の契約の項目とも照らす） */
const CONTRACT_FIELDS: Record<keyof EditContract, Rule> = {
  kind: {
    merge:
      'fields only when every part is fields with the same target and no membership; else paths',
    refine: 'open only for unrestricted requests without userScope narrowing',
    validate: 'informational (permit decides)',
  },
  restricted: {
    merge: 'any part restricted → restricted',
    refine: 'kept',
    validate: 'informational (restricted unresolved requests never reach an open contract)',
  },
  permit: {
    merge:
      'union of part permits; a part with permit null (unresolved) → clarify clause_unresolved',
    refine: 'intersected with userScope and allowedPaths; dropped requested paths → clarify',
    validate:
      'changed leaf outside permit → outside (unless a presence/membership rule governs the path)',
  },
  membership: {
    merge:
      'per path; mode conflict → clarify; ids union; mustRemove union; create via mergeCreate (binding lost → clarify)',
    refine: 'outside userScope → clarify; any membership with allowedPaths → clarify',
    validate:
      'membershipOk regardless of permit; mustRemove and create minimum checked on the final document',
  },
  presence: {
    merge: 'union; groups prefixed with the part index (conjunctive across parts)',
    refine: 'outside userScope → clarify; outside allowedPaths → clarify',
    validate: 'presenceOk regardless of permit; each group done on the final document',
  },
  devices: {
    merge: 'union',
    refine: 'kept',
    validate: 'informational (permit holds device leaves)',
  },
  protect: {
    merge: 'union',
    refine: 'kept (not narrowed by scope)',
    validate: 'changed path of a protected field → protected',
  },
  protectSections: {
    merge: 'union',
    refine: 'kept',
    validate: 'changed path inside, or section missing → protected',
  },
  guards: {
    merge: 'union by path (no first-part inheritance); permit/presence inside a guard → clarify',
    refine: 'guarded paths removed from permit; explicitly requested guarded field → clarify',
    validate: 'value at path on the final document must equal the original',
  },
  orderGuards: {
    merge: 'union',
    refine: 'kept; with a reorder or move obligation → clarify (prohibition_conflict)',
    validate: 'relative order of kept ids unchanged',
  },
  translationGuards: { merge: 'union', refine: 'kept', validate: 'translation value unchanged' },
  visible: {
    merge: 'union',
    refine: 'kept; with a requested removal or hide → clarify',
    validate: 'section present and hidden flags unchanged',
  },
  literals: {
    merge:
      'per path; different values → clarify literal_conflict; same values → others intersected (never widened)',
    refine: '2+ distinct literals for one field → clarify literal_conflict',
    validate: 'path (or a common alternative) holds the literal on the final document',
  },
  target: {
    merge: 'kept only when every part names the same target',
    refine: 'kept',
    validate: 'informational',
  },
  fields: { merge: 'union', refine: 'kept', validate: 'informational' },
  current: {
    merge: 'merged map (values read from the same document)',
    refine: 'kept',
    validate: 'informational (repair prompt only)',
  },
  values: {
    merge:
      'per path; different expectation → clarify value_conflict; required if either part requires; trend groups prefixed with the part index',
    refine: 'kept; required value inside a guard → clarify',
    validate:
      'direction on change; required equals/bool on the final document; each trend group satisfied',
  },
  positions: {
    merge: 'union; two additions with a positioned addition → clarify create_binding_unresolved',
    refine: 'kept; with an order guard → clarify',
    validate: 'positionHolds on the final document when anything changed',
  },
  membershipGuards: {
    merge: 'union',
    refine: 'kept; with a requested add/remove of the forbidden kind → clarify',
    validate: 'forbidden add/remove (by type when typed) → membership',
  },
  prohibitNew: {
    merge: 'union',
    refine: 'kept',
    validate: 'new instance of the field → protected',
  },
  prohibitRemoved: {
    merge: 'union',
    refine: 'kept',
    validate: 'removed instance of the field → protected',
  },
};

const CREATE_FIELDS: Record<keyof CreateSpec, Rule> = {
  byType: {
    merge: 'summed per type; texts with 2+ kinds (or more than one element) → clarify',
    refine: 'kept',
    validate: 'per type min/max (navigation items by destination pageId)',
  },
  at: {
    merge: 'two additions with a place → clarify create_binding_unresolved',
    refine: 'kept',
    validate: 'the added items begin at this place of the list',
  },
  count: { merge: 'summed', refine: 'kept', validate: 'total added min/max' },
  appendOnly: { merge: 'any', refine: 'kept', validate: 'added items only after existing ones' },
  nav: { merge: 'any', refine: 'kept', validate: 'one appended navigation item per added page' },
  navForAdded: { merge: 'any', refine: 'kept', validate: 'added items point to added pages only' },
  navTargets: {
    merge: 'union (each destination also counted in byType)',
    refine: 'one clause naming 2+ destinations → clarify',
    validate: 'added items point to the named pages only',
  },
  texts: {
    merge:
      'listed per clause (round 10: not deduplicated); binding to a specific element is lost when 2+ elements may be added → clarify',
    refine: 'kept',
    validate: 'each text present in an added element',
  },
  fields: {
    merge: 'listed per clause (round 10); counted with texts as wording obligations',
    refine: 'attached from a descriptor field literal; not attachable → clarify',
    validate: 'an added element has a leaf of that field with that wording',
  },
  named: {
    merge: 'summed (round 10: elements that carry wording, identical wording counted twice)',
    refine: '1 for a clause adding exactly one element, else 2+ (each vs one unknown)',
    validate: '2+ worded elements when 2+ elements may be added → clarify before inference',
  },
};

const MEMBERSHIP_FIELDS: Record<keyof Membership, Rule> = {
  path: { merge: 'key', refine: 'scope check', validate: 'key' },
  mode: { merge: 'conflict → clarify', refine: 'kept', validate: 'add / remove / reorder' },
  ids: { merge: 'union (permission)', refine: 'kept', validate: 'removable / movable ids' },
  mustRemove: {
    merge: 'union (obligation)',
    refine: 'kept; with a remove prohibition or protected value → clarify',
    validate: 'absent on the final document',
  },
  create: { merge: 'mergeCreate', refine: 'kept', validate: 'createOk' },
};

function blank(over: Partial<EditContract> = {}): EditContract {
  return {
    kind: 'paths',
    restricted: false,
    permit: [],
    membership: [],
    presence: [],
    devices: [],
    protect: [],
    protectSections: [],
    guards: [],
    orderGuards: [],
    translationGuards: [],
    visible: [],
    literals: [],
    target: null,
    fields: [],
    current: {},
    values: [],
    positions: [],
    membershipGuards: [],
    prohibitNew: [],
    prohibitRemoved: [],
    ...over,
  };
}

const merge = (parts: EditContract[]) => {
  const r = mergeContracts(parts, 'en');
  if ('question' in r) throw new Error(`clarified: ${r.reason}`);
  return r.contract;
};
const mergeReason = (parts: EditContract[]) => {
  const r = mergeContracts(parts, 'en');
  return 'question' in r ? r.reason : 'contract';
};

type Doc = SiteDocument;
const pageOf = (d: Doc, id: string) => d.pages.find((p) => p.id === id)!;
const props = (d: Doc, pid: string, sid: string) =>
  pageOf(d, pid).sections.find((s) => s.id === sid)!.props as Record<string, unknown>;
const scene = (d: Doc, pid: string) =>
  pageOf(d, pid).scene as unknown as {
    motion: { rotateSpeed: number; autoRotate: boolean };
    lighting: { intensity: number };
  };
function withChange(doc: Doc, f: (d: Doc) => void): Doc {
  const after = structuredClone(doc);
  f(after);
  return after;
}
const kinds = (c: EditContract, before: Doc, after: Doc) =>
  contractViolations(c, before, after).map((v) => `${v.kind}@${v.path}`);

describe('P1-A-004（9 回目）：契約の項目の有限の表', () => {
  it('表の項目は、実際の契約の項目と同じ（扱いを決めない項目を足せない）', () => {
    const doc = editFixtureDoc();
    const scope = [`page:${HOME}`];
    const r = resolveEditContract(editIntent('Change the homepage hero heading to "New Light"'), {
      userScope: scope,
      allowedPaths: null,
      focus: scope,
      doc,
      responseLocale: 'en',
      contentLocale: 'en',
    });
    expect('contract' in r).toBe(true);
    if (!('contract' in r)) return;
    expect(Object.keys(r.contract).sort()).toEqual(Object.keys(CONTRACT_FIELDS).sort());
    expect(Object.keys(blank()).sort()).toEqual(Object.keys(CONTRACT_FIELDS).sort());
    // 合成した契約も同じ項目（合成で項目を落とさない・足さない）
    const m = merge([r.contract, r.contract]);
    expect(Object.keys(m).sort()).toEqual(Object.keys(CONTRACT_FIELDS).sort());
    for (const rule of [
      ...Object.values(CONTRACT_FIELDS),
      ...Object.values(CREATE_FIELDS),
      ...Object.values(MEMBERSHIP_FIELDS),
    ]) {
      expect(rule.merge.length).toBeGreaterThan(0);
      expect(rule.refine.length).toBeGreaterThan(0);
      expect(rule.validate.length).toBeGreaterThan(0);
    }
  });

  it('追加の決まり・顔ぶれの決まりの表は、10 個（10 回目に文言の項目と義務の数を、15 回目に足す場所を足した）と 5 つの項目', () => {
    expect(Object.keys(CREATE_FIELDS)).toHaveLength(10);
    expect(Object.keys(MEMBERSHIP_FIELDS)).toHaveLength(5);
  });
});

describe('P1-A-004（9 回目）：合成で決まりを落とさない（不変条件 4）', () => {
  // 各項目に 1 つの決まりを置いた節と、空の節を、両方の順で合わせる：最初の節の引き継ぎで落ちないこと
  const samples: Partial<EditContract>[] = [
    { protect: ['heading'] },
    { protectSections: [FEAT] },
    { guards: [{ path: `${heroPath}.props.subheading`, field: 'subheading', value: '"x"' }] },
    { orderGuards: [{ path: `pages[${HOME}].sections[]`, ids: [HERO, FEAT, TEXT] }] },
    { translationGuards: [{ lang: 'en', key: 'k', value: '"v"' }] },
    { visible: [`pages[${HOME}].sections[${FEAT}]`] },
    { membershipGuards: [{ path: `pages[${HOME}].sections[]`, forbid: ['add'] }] },
    { prohibitNew: ['heading'] },
    { prohibitRemoved: ['image'] },
    { presence: [{ path: `${heroPath}.props.media`, mode: 'remove' }] },
    {
      values: [
        { path: `pages[${PROD}].scene.motion.rotateSpeed`, expect: { kind: 'gt', value: 6 } },
      ],
    },
    {
      positions: [{ page: HOME, ids: [HERO], ref: TEXT, relation: 'after', device: null }],
    },
    {
      literals: [{ path: `${heroPath}.props.heading`, field: 'heading', values: ['New Light'] }],
    },
    {
      membership: [
        { path: `pages[${HOME}].sections[]`, mode: 'remove', ids: [TEXT], mustRemove: [TEXT] },
      ],
    },
    { devices: ['mobile'] },
    { fields: ['heading'] },
    { restricted: true },
  ];
  for (const s of samples) {
    const key = Object.keys(s)[0] as keyof EditContract;
    it(`${key}：空の節との合成で残る（両方の順）`, () => {
      for (const parts of [
        [blank(), blank(s)],
        [blank(s), blank()],
      ]) {
        const m = merge(parts);
        if (key === 'restricted') expect(m.restricted).toBe(true);
        else expect(m[key]).toEqual(expect.arrayContaining(s[key] as unknown[]));
      }
    });
  }

  it('違う守る値を持つ 2 つの節：両方の守る値が残り、どちらの値を変えても外れる', () => {
    const doc = editFixtureDoc();
    const g1 = { path: `${heroPath}.props.subheading`, field: 'subheading' as const };
    const g2 = {
      path: `pages[${HOME}].sections[${FEAT}].props.heading`,
      field: 'heading' as const,
    };
    const sub = JSON.stringify(props(doc, HOME, HERO).subheading);
    const feat = JSON.stringify(props(doc, HOME, FEAT).heading);
    const m = merge([
      blank({ guards: [{ ...g1, value: sub }] }),
      blank({ guards: [{ ...g2, value: feat }], permit: [`${heroPath}.props.heading`] }),
    ]);
    expect(m.guards.map((g) => g.path).sort()).toEqual([g1.path, g2.path].sort());
    const a1 = withChange(doc, (d) => (props(d, HOME, HERO).subheading = 'X'));
    const a2 = withChange(doc, (d) => (props(d, HOME, FEAT).heading = 'X'));
    expect(kinds(m, doc, a1)).toContain(`protected@${g1.path}`);
    expect(kinds(m, doc, a2)).toContain(`protected@${g2.path}`);
  });

  it('同じパスの文言の決まり：ほかに入れてよいパスは、両方が許すものだけ（広い候補で弱めない）', () => {
    const doc = editFixtureDoc();
    const p = `${heroPath}.props.heading`;
    const other = `pages[${HOME}].sections[${FEAT}].props.heading`;
    const m = merge([
      blank({
        permit: [p, other],
        literals: [{ path: p, field: 'heading', values: ['A'], others: [other] }],
      }),
      blank({ permit: [p], literals: [{ path: p, field: 'heading', values: ['A'] }] }),
    ]);
    expect(m.literals).toEqual([{ path: p, field: 'heading', values: ['A'] }]);
    // 文言を別の部品にだけ入れた出力は外れる（2 つ目の節は、このパスの文言を求める）
    const onOther = withChange(doc, (d) => (props(d, HOME, FEAT).heading = 'A'));
    expect(kinds(m, doc, onOther)).toContain(`literal@${p}`);
  });

  it('同じパスの値の決まり：どちらかが頼まれた変更なら、頼まれた変更のまま', () => {
    const p = `pages[${PROD}].scene.motion.rotateSpeed`;
    const eq = { kind: 'equals' as const, value: '3' };
    for (const parts of [
      [
        blank({ values: [{ path: p, expect: eq, required: true }] }),
        blank({ values: [{ path: p, expect: eq }] }),
      ],
      [
        blank({ values: [{ path: p, expect: eq }] }),
        blank({ values: [{ path: p, expect: eq, required: true }] }),
      ],
    ])
      expect(merge(parts).values[0]!.required).toBe(true);
  });

  it('頼まれた削除（mustRemove）は合成で合わさり、片方だけの削除は外れる', () => {
    const doc = editFixtureDoc();
    const path = `pages[${HOME}].sections[]`;
    const m = merge([
      blank({ membership: [{ path, mode: 'remove', ids: [TEXT], mustRemove: [TEXT] }] }),
      blank({ membership: [{ path, mode: 'remove', ids: [FEAT], mustRemove: [FEAT] }] }),
    ]);
    expect([...(m.membership[0]!.mustRemove ?? [])].sort()).toEqual([FEAT, TEXT].sort());
    const onlyText = withChange(doc, (d) => {
      pageOf(d, HOME).sections = pageOf(d, HOME).sections.filter((s) => s.id !== TEXT);
    });
    expect(kinds(m, doc, onlyText)).toContain(`missing@pages[${HOME}].sections[${FEAT}]`);
  });

  it('同じ並びへの違う顔ぶれの変更・違う文言・違う値は確かめる', () => {
    const path = `pages[${HOME}].sections[]`;
    const p = `${heroPath}.props.heading`;
    const q = `pages[${PROD}].scene.motion.rotateSpeed`;
    expect(
      mergeReason([
        blank({ membership: [{ path, mode: 'remove', ids: [TEXT] }] }),
        blank({ membership: [{ path, mode: 'reorder', ids: [HERO] }] }),
      ]),
    ).toBe('membership_conflict');
    expect(
      mergeReason([
        blank({ literals: [{ path: p, field: 'heading', values: ['A'] }] }),
        blank({ literals: [{ path: p, field: 'heading', values: ['B'] }] }),
      ]),
    ).toBe('literal_conflict');
    expect(
      mergeReason([
        blank({ values: [{ path: q, expect: { kind: 'equals', value: '3' } }] }),
        blank({ values: [{ path: q, expect: { kind: 'equals', value: '4' } }] }),
      ]),
    ).toBe('value_conflict');
    expect(mergeReason([blank(), blank({ permit: null })])).toBe('clause_unresolved');
  });

  it('ある節の変えるパス・付け外しが、別の節の守る値の中なら確かめる', () => {
    const g = { path: `${heroPath}.props.heading`, field: 'heading' as const, value: '"x"' };
    expect(mergeReason([blank({ guards: [g] }), blank({ permit: [g.path] })])).toBe(
      'protect_conflict',
    );
    expect(
      mergeReason([
        blank({ guards: [{ ...g, path: `${heroPath}.props.media` }] }),
        blank({ presence: [{ path: `${heroPath}.props.media`, mode: 'remove' }] }),
      ]),
    ).toBe('protect_conflict');
  });

  it('追加の決まりの合成で、要素ごとの文言・種類の結び付けが保てなければ確かめる', () => {
    const path = `pages[${HOME}].sections[]`;
    const add = (create: CreateSpec): EditContract =>
      blank({ membership: [{ path, mode: 'add', create }] });
    const one = { min: 1, max: 1 };
    const faqAlpha = add({ byType: { faq: one }, count: one, texts: ['Alpha'] });
    const featBeta = add({ byType: { features: one }, count: one, texts: ['Beta'] });
    const anyOne = add({ byType: { '*': one }, count: one });
    const faq = add({ byType: { faq: one }, count: one });
    // 合成した契約は、どの要素にどの文言かを持てない
    for (const parts of [
      [faqAlpha, featBeta],
      [faqAlpha, anyOne],
    ]) {
      const m = mergeContracts(parts, 'en');
      const lost =
        'question' in m
          ? m.reason
          : resolveEditContractLost(m.contract)
            ? 'create_binding_unresolved'
            : 'contract';
      expect(lost).toBe('create_binding_unresolved');
    }
    // 文言のない型のある追加と、型のない追加は、そのまま（2 つ、そのうち FAQ が 1 つ以上）
    const m = merge([faq, anyOne]);
    expect(m.membership[0]!.create).toMatchObject({ count: { min: 2, max: 2 } });
    expect(resolveEditContractLost(m)).toBe(false);
  });
});

/** resolveEditContract の最後の確かめ（createBindingLost）と同じ判定 */
function resolveEditContractLost(c: EditContract): boolean {
  return c.membership.some((m) => m.create && createBindingLost(m.create));
}

describe('P1-A-004（9 回目）：変えてよいパスは、付け外し・顔ぶれ・守る値・禁止の決まりより弱い（不変条件 3）', () => {
  // 広い許可：トップ全体（permit）と、範囲を狭めない契約（permit null）の両方で同じ結果になること
  const broad = [`pages[${HOME}]`];
  const both = (over: Partial<EditContract>) => [
    blank({ ...over, permit: broad }),
    blank({ ...over, kind: 'open', permit: null }),
  ];
  const withMedia = () => {
    const d = editFixtureDoc();
    props(d, HOME, HERO).media = { assetId: 'ast_000000000001', alt: 'x' };
    return d;
  };

  it('画像の削除だけの許可：差し替えは外れ、削除は通る', () => {
    const doc = withMedia();
    for (const c of both({ presence: [{ path: `${heroPath}.props.media`, mode: 'remove' }] })) {
      const replaced = withChange(doc, (d) => {
        props(d, HOME, HERO).media = { assetId: 'ast_000000000002', alt: 'x' };
      });
      const removed = withChange(doc, (d) => delete props(d, HOME, HERO).media);
      expect(kinds(c, doc, replaced).length).toBeGreaterThan(0);
      expect(kinds(c, doc, removed)).toEqual([]);
    }
  });

  it('頼まれた付け外しは、ほかの変更だけの出力では満たさない（不変条件 7）', () => {
    const doc = withMedia();
    for (const c of both({ presence: [{ path: `${heroPath}.props.media`, mode: 'remove' }] })) {
      const headingOnly = withChange(doc, (d) => (props(d, HOME, HERO).heading = 'X'));
      expect(kinds(c, doc, headingOnly)).toContain(`missing@${heroPath}.props.media`);
    }
  });

  it('追加の決まり：広い許可でも、違う種類の追加は外れる', () => {
    const doc = editFixtureDoc();
    const one = { min: 1, max: 1 };
    for (const c of both({
      membership: [
        {
          path: `pages[${HOME}].sections[]`,
          mode: 'add',
          create: { byType: { faq: one }, count: one },
        },
      ],
    })) {
      const text = withChange(doc, (d) =>
        pageOf(d, HOME).sections.push({
          id: 'sec_newtxt0001',
          type: 'text',
          props: { heading: 'T', body: 'B' },
        } as never),
      );
      expect(kinds(c, doc, text)).toContain(`membership@pages[${HOME}].sections[]`);
    }
  });

  it('頼まれた削除：広い許可でも、消さずにほかを変えた出力は外れる', () => {
    const doc = editFixtureDoc();
    for (const c of both({
      membership: [
        { path: `pages[${HOME}].sections[]`, mode: 'remove', ids: [TEXT], mustRemove: [TEXT] },
      ],
    })) {
      const headingOnly = withChange(doc, (d) => (props(d, HOME, HERO).heading = 'X'));
      expect(kinds(c, doc, headingOnly)).toContain(`missing@pages[${HOME}].sections[${TEXT}]`);
    }
  });

  it('顔ぶれの禁止・守る値・新しく作らせない・消させない・消さない部品・守る並び・訳：広い許可でも外れる', () => {
    const doc = withMedia();
    const cases: [Partial<EditContract>, (d: Doc) => void][] = [
      [
        { membershipGuards: [{ path: `pages[${HOME}].sections[]`, forbid: ['remove'] }] },
        (d) => (pageOf(d, HOME).sections = pageOf(d, HOME).sections.filter((s) => s.id !== TEXT)),
      ],
      [
        {
          guards: [
            {
              path: `${heroPath}.props.subheading`,
              field: 'subheading',
              value: JSON.stringify(props(doc, HOME, HERO).subheading),
            },
          ],
        },
        (d) => (props(d, HOME, HERO).subheading = 'X'),
      ],
      [{ prohibitNew: ['subheading'] }, (d) => (props(d, HOME, FEAT).subheading = 'X')],
      [{ prohibitRemoved: ['image'] }, (d) => delete props(d, HOME, HERO).media],
      [
        { visible: [`pages[${HOME}].sections[${FEAT}]`] },
        (d) => {
          const s = pageOf(d, HOME).sections.find((x) => x.id === FEAT)!;
          (s as { layout?: unknown }).layout = { mobile: { hidden: true } };
        },
      ],
      [
        { orderGuards: [{ path: `pages[${HOME}].sections[]`, ids: [HERO, FEAT, TEXT] }] },
        (d) => pageOf(d, HOME).sections.reverse(),
      ],
      [{ protect: ['heading'] }, (d) => (props(d, HOME, FEAT).heading = 'X')],
      [{ protectSections: [FEAT] }, (d) => (props(d, HOME, FEAT).heading = 'X')],
    ];
    for (const [over, f] of cases)
      for (const c of both(over)) {
        const after = withChange(doc, f);
        expect(kinds(c, doc, after).length, JSON.stringify(over)).toBeGreaterThan(0);
      }
  });
});

describe('P1-A-004（9 回目）：別々の義務は「かつ」（不変条件 1）・最後の文書で確かめる（不変条件 7）', () => {
  const speed = `pages[${PROD}].scene.motion.rotateSpeed`;
  const light = `pages[${PROD}].scene.lighting.intensity`;

  it('節ごとの増減の組：片方だけ満たす出力は外れる。同じ名前の組でも、節が違えば別の組', () => {
    const doc = editFixtureDoc();
    const m = merge([
      blank({
        permit: [speed],
        values: [{ path: speed, expect: { kind: 'gt', value: 6 }, required: true, group: 'g' }],
      }),
      blank({
        permit: [light],
        values: [{ path: light, expect: { kind: 'gt', value: 1.1 }, required: true, group: 'g' }],
      }),
    ]);
    const fast = withChange(doc, (d) => (scene(d, PROD).motion.rotateSpeed = 9));
    const both = withChange(doc, (d) => {
      scene(d, PROD).motion.rotateSpeed = 9;
      scene(d, PROD).lighting.intensity = 1.6;
    });
    expect(kinds(m, doc, fast)).toContain(`value@${light}`);
    expect(kinds(m, doc, both)).toEqual([]);
  });

  it('1 つの節の中の候補の組（どれか 1 つ）は、そのまま「どれか 1 つ」', () => {
    const doc = editFixtureDoc();
    const c = blank({
      permit: [speed, light],
      values: [
        { path: speed, expect: { kind: 'gt', value: 6 }, required: true, group: 'g' },
        { path: light, expect: { kind: 'gt', value: 1.1 }, required: true, group: 'g' },
      ],
    });
    const fast = withChange(doc, (d) => (scene(d, PROD).motion.rotateSpeed = 9));
    expect(kinds(c, doc, fast)).toEqual([]);
  });

  it('位置の決まり：ほかの変更だけの出力は外れる。もうその位置にあれば、動かさなくても満たす', () => {
    const doc = editFixtureDoc();
    const c = blank({
      permit: [`${heroPath}.props.heading`],
      membership: [{ path: `pages[${HOME}].sections[]`, mode: 'reorder', ids: [HERO] }],
      positions: [{ page: HOME, ids: [HERO], ref: TEXT, relation: 'after', device: null }],
    });
    const headingOnly = withChange(doc, (d) => (props(d, HOME, HERO).heading = 'X'));
    expect(kinds(c, doc, headingOnly)).toContain(`position@pages[${HOME}].sections[]`);
    // 前の文書で、もうメインビジュアルが本文の後ろ
    const moved = withChange(doc, (d) => {
      const s = pageOf(d, HOME).sections;
      s.push(s.shift()!);
    });
    const headingOnlyThere = withChange(moved, (d) => (props(d, HOME, HERO).heading = 'X'));
    expect(kinds(c, moved, headingOnlyThere)).toEqual([]);
  });

  it('頼まれた値がもうその値なら、ほかの変更だけで満たす（決まった値）', () => {
    const doc = editFixtureDoc();
    const c = blank({
      permit: [speed, `pages[${PROD}].sections[sec_phero00001].props.heading`],
      values: [{ path: speed, expect: { kind: 'equals', value: '6' }, required: true }],
    });
    const other = withChange(doc, (d) => (props(d, PROD, 'sec_phero00001').heading = 'X'));
    expect(kinds(c, doc, other)).toEqual([]);
    const c3 = blank({
      ...c,
      values: [{ path: speed, expect: { kind: 'equals', value: '3' }, required: true }],
    });
    expect(kinds(c3, doc, other)).toContain(`value@${speed}`);
  });
});

describe('P1-A-004（9 回目）：義務と禁止の食い違いは確かめる（不変条件 6）', () => {
  const path = `pages[${HOME}].sections[]`;
  const one = { min: 1, max: 1 };
  const cases: [string, Partial<EditContract>, boolean][] = [
    [
      '頼まれた削除と、削除の禁止',
      {
        membership: [{ path, mode: 'remove', ids: [TEXT], mustRemove: [TEXT] }],
        membershipGuards: [{ path, forbid: ['remove'] }],
      },
      true,
    ],
    [
      '頼まれた削除と、消さない部品',
      {
        membership: [{ path, mode: 'remove', ids: [TEXT], mustRemove: [TEXT] }],
        visible: [`pages[${HOME}].sections[${TEXT}]`],
      },
      true,
    ],
    [
      '頼まれた削除と、部品の中の守る値',
      {
        membership: [{ path, mode: 'remove', ids: [TEXT], mustRemove: [TEXT] }],
        guards: [
          { path: `pages[${HOME}].sections[${TEXT}].props.body`, field: 'body', value: '"b"' },
        ],
      },
      true,
    ],
    [
      '型のない追加と、追加の禁止',
      {
        membership: [{ path, mode: 'add', create: { byType: { '*': one }, count: one } }],
        membershipGuards: [{ path, forbid: ['add'] }],
      },
      true,
    ],
    [
      'FAQ の追加と、FAQ の追加の禁止',
      {
        membership: [{ path, mode: 'add', create: { byType: { faq: one }, count: one } }],
        membershipGuards: [{ path, forbid: ['add'], types: ['faq'] }],
      },
      true,
    ],
    [
      '並べ替えと、守る並び',
      {
        membership: [{ path, mode: 'reorder', ids: [HERO] }],
        orderGuards: [{ path, ids: [HERO, FEAT, TEXT] }],
      },
      true,
    ],
    [
      '頼まれた値と、守る値',
      {
        values: [
          {
            path: `pages[${PROD}].scene.motion.rotateSpeed`,
            expect: { kind: 'gt', value: 6 },
            required: true,
          },
        ],
        guards: [{ path: `pages[${PROD}].scene`, field: 'scene', value: '{}' }],
      },
      true,
    ],
    [
      '隠す依頼と、隠さない部品',
      {
        values: [
          {
            path: `pages[${HOME}].sections[${FEAT}].layout.mobile.hidden`,
            expect: { kind: 'bool', value: true },
            required: true,
          },
        ],
        visible: [`pages[${HOME}].sections[${FEAT}]`],
      },
      true,
    ],
    // 対照：両立する組（確かめない）
    [
      '対照：FAQ の追加と、本文の部品の追加の禁止（種類が違う）',
      {
        membership: [{ path, mode: 'add', create: { byType: { faq: one }, count: one } }],
        membershipGuards: [{ path, forbid: ['add'], types: ['text'] }],
      },
      false,
    ],
    [
      '対照：頼まれた削除と、追加の禁止',
      {
        membership: [{ path, mode: 'remove', ids: [TEXT], mustRemove: [TEXT] }],
        membershipGuards: [{ path, forbid: ['add'] }],
      },
      false,
    ],
    [
      '対照：頼まれた削除と、ほかの部品の守る値',
      {
        membership: [{ path, mode: 'remove', ids: [TEXT], mustRemove: [TEXT] }],
        guards: [{ path: `${heroPath}.props.heading`, field: 'heading', value: '"h"' }],
      },
      false,
    ],
  ];
  for (const [name, over, conflict] of cases)
    it(name, () => {
      expect(obligationConflict(blank(over))).toBe(conflict);
    });
});

describe('P1-A-004（9 回目）：絞り込みで頼まれた操作を捨てない（不変条件 5）・もう満たしている位置（不変条件 7）', () => {
  const resolveWith = (
    text: string,
    lang: 'ja' | 'en' | 'ko',
    userScope: string[],
    allowedPaths: string[] | null,
    doc: Doc = editFixtureDoc(),
  ) =>
    resolveEditContract(editIntent(text), {
      userScope,
      allowedPaths,
      focus: userScope,
      doc,
      responseLocale: lang,
      contentLocale: lang,
    });
  const hero = [`section:${HERO}`];
  const TWO = {
    en: 'Change the hero heading to "New Light" and change the hero subheading to "New Description"',
    ja: 'メインビジュアルの見出しを「新しい光」に変えて、小見出しを「新しい説明」に変えて',
    ko: '히어로 제목을 "새로운 빛"으로 바꾸고 부제목을 "새로운 설명"으로 바꿔 주세요',
  } as const;

  for (const lang of ['en', 'ja', 'ko'] as const)
    it(`見出しだけの指定で、見出しと小見出しを頼む（${lang}）：小見出しを捨てずに確かめる`, () => {
      const r = resolveWith(TWO[lang], lang, hero, ['props.heading']);
      expect('question' in r && r.reason).toBe('allowed_paths_excludes_request');
      expect('question' in r && r.question).toMatch(/subheading|小見出し|부제목/);
    });

  it('対照：見出しと小見出しの指定では、両方の文言の決まりを持つ契約', () => {
    const r = resolveWith(TWO.en, 'en', hero, ['props.heading', 'props.subheading']);
    expect('contract' in r).toBe(true);
    if (!('contract' in r)) return;
    expect(r.contract.literals.map((l) => [l.field, l.values])).toEqual([
      ['heading', ['New Light']],
      ['subheading', ['New Description']],
    ]);
  });

  it('対照：見出しだけの指定で「ボタンは変えないで」を添えても、変える操作は落ちない（契約を作る）', () => {
    const r = resolveWith(
      'Change the hero heading to "New Light" and do not change the button',
      'en',
      hero,
      ['props.heading'],
    );
    expect('contract' in r && r.contract.permit).toEqual([`${heroPath}.props.heading`]);
  });

  it('項目の指定で表せない並べ替え・追加は、空の名前でなく、その呼び名で確かめる', () => {
    for (const text of [
      'Move the hero below the text section and change the hero heading to "New Light"',
      'Add a FAQ section and change the hero heading to "New Light"',
    ]) {
      const r = resolveWith(text, 'en', [`page:${HOME}`], ['props.heading']);
      expect('question' in r).toBe(true);
      if (!('question' in r)) continue;
      expect(r.question).not.toMatch(/The {2}in/);
      expect(r.question).toMatch(/adding, removing or reordering|heading/);
    }
  });

  it('もう満たしている移動と、ほかの変更：確かめずに位置の決まりとして残す（動かさない出力を通し、ほかへ動かす出力は外す）', () => {
    const doc = editFixtureDoc();
    const s = pageOf(doc, HOME).sections;
    s.push(s.shift()!); // メインビジュアルは、もう本文の下
    const r = resolveWith(
      'Move the hero below the text section and change the hero heading to "New Light"',
      'en',
      [`page:${HOME}`],
      null,
      doc,
    );
    expect('contract' in r).toBe(true);
    if (!('contract' in r)) return;
    const headingOnly = withChange(doc, (d) => (props(d, HOME, HERO).heading = 'New Light'));
    expect(kinds(r.contract, doc, headingOnly)).toEqual([]);
    const movedAway = withChange(headingOnly, (d) => {
      const x = pageOf(d, HOME).sections;
      x.unshift(x.pop()!);
    });
    expect(kinds(r.contract, doc, movedAway)).toContain(`position@pages[${HOME}].sections[]`);
    // 移動だけの依頼は、これまでどおり確かめる（する変更がない）
    const only = resolveWith(
      'Move the hero below the text section',
      'en',
      [`page:${HOME}`],
      null,
      doc,
    );
    expect('question' in only && only.reason).toBe('already_in_state');
  });
});
