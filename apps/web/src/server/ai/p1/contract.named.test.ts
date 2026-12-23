import { applyOps, Section, type EditOp, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import {
  contractViolations,
  resolveEditContract,
  resolvePageFocus,
  selectionConflict,
  typesUnderSelection,
  type EditContract,
} from './contract';
import { clarifyQuestion, conflictQuestion, editIntent } from './intent';

/**
 * Requests that say where or what not, but no field (round 14 of the independent audit, the class of P1-C-007 and P1-C-010). Each of them
 * used to be read as "anything in the selection".
 *
 * - A section and a place is a move with every verb ("2番目に置いて", "Put the features section in second place"). It gets the contract of the
 *   same request with the move verb, or a question.
 * - A move, a removal or hiding without a known section asks which one.
 * - "Without creating a new section" is the same ban as "without adding a new section". A request that only forbids asks.
 * - "Make the hero stand out": nothing outside of the hero changes. "Make the hero blue", "Make the heading bigger": the AI can't, and says how
 *   to do it by hand.
 *
 * Only the development fixture and sentences written for this file are used.
 */

type Loc = 'ja' | 'en' | 'ko';
const LANGS: Loc[] = ['ja', 'en', 'ko'];
const HOME = 'pg_home000001';
const HERO = 'sec_hero000001';
const FEAT = 'sec_feat000001';
const TEXT = 'sec_text000001';
const CTA = 'sec_ctaa000001';
const ON_PAGE = `page:${HOME}`;
type Scope = string | null;
/** The page, the section itself, and nothing selected (the search returns the page) */
const scopesOf = (id: string): Scope[] => [ON_PAGE, `section:${id}`, 'site', null];

const doc = (): SiteDocument => {
  const d = editFixtureDoc();
  d.pages
    .find((p) => p.id === HOME)!
    .sections.push(
      Section.parse({
        id: CTA,
        type: 'cta',
        props: {
          heading: 'CTA',
          primary: { label: 'OLD', action: { type: 'page', pageId: HOME } },
        },
      }),
    );
  return d;
};

type Decision = { reason: string; question: string } | { contract: EditContract };
/** What runEditP1 decides before the inference that edits, in the same order */
function decide(d: SiteDocument, t: string, scope: Scope, l: Loc): Decision {
  const read = editIntent(t, d);
  const userScope = scope ? [scope] : null;
  const mismatch = selectionConflict(read, userScope, d, l);
  if (mismatch) return mismatch;
  const intent = scope?.startsWith('section:')
    ? { ...read, sectionTypes: typesUnderSelection(read) }
    : read;
  const both = conflictQuestion(intent, { focus: userScope ?? [], doc: d, responseLocale: l });
  if (both) return { reason: 'conflict', question: both };
  const located = !scope || scope === 'site' ? (intent.addPage ? ['pages'] : [ON_PAGE]) : [scope];
  const page = resolvePageFocus(intent, { userScope, focus: located, doc: d, responseLocale: l });
  if ('question' in page) return page;
  const input = { userScope, allowedPaths: null, focus: page.focus ?? located, doc: d };
  const unclear = clarifyQuestion(intent, { ...input, responseLocale: l });
  if (unclear) return { reason: 'clarify', question: unclear };
  return resolveEditContract(intent, { ...input, located, responseLocale: l, contentLocale: l });
}
const asked = (d: Decision): d is { reason: string; question: string } => 'question' in d;
const outcome = (d: Decision) =>
  asked(d) ? `asks ${d.reason}` : JSON.stringify({ ...d.contract, kind: undefined });
/** An output that the contract lets through */
const passes = (contract: EditContract, d: SiteDocument, ops: unknown[]) =>
  !contractViolations(contract, d, applyOps(d, ops as EditOp[]).document).length;

const NAMES: Record<Loc, Record<string, string>> = {
  ja: {
    [HERO]: 'メインビジュアル',
    [FEAT]: '特長の部品',
    [TEXT]: '本文の部品',
    [CTA]: 'CTAの部品',
  },
  en: {
    [HERO]: 'the hero section',
    [FEAT]: 'the features section',
    [TEXT]: 'the text section',
    [CTA]: 'the CTA section',
  },
  ko: { [HERO]: '메인 비주얼', [FEAT]: '특징 섹션', [TEXT]: '본문 섹션', [CTA]: 'CTA 섹션' },
};
const SECTIONS = [HERO, FEAT, TEXT, CTA];

describe('a section and a place', () => {
  const PLACES: Record<Loc, (ref: string) => string[]> = {
    ja: (r) => [
      '一番上に',
      '一番下に',
      '1番目に',
      '2番目に',
      '3番目に',
      `${r}の下に`,
      `${r}の上に`,
    ],
    en: (r) => [
      'at the top',
      'at the bottom',
      'in first place',
      'in second place',
      'in third place',
      `below ${r}`,
      `above ${r}`,
    ],
    ko: (r) => [
      '맨 위에',
      '맨 아래에',
      '1번째에',
      '2번째에',
      '3번째에',
      `${r} 아래에`,
      `${r} 위에`,
    ],
  };
  /** The first one is the move verb */
  const VERBS: Record<Loc, ((s: string, at: string) => string)[]> = {
    ja: [
      (s, at) => `${s}を${at}移動して`,
      (s, at) => `${s}を${at}置いて`,
      (s, at) => `${s}を${at}置いてください`,
      (s, at) => `${s}を${at}配置して`,
      (s, at) => `${s}は${at}置きたい`,
      (s, at) => `${s}を${at}持ってきて`,
      (s, at) => `${s}を${at}並べて`,
      (s, at) => `${s}を${at}表示して`,
      (s, at) => `${at}${s}を置いて`,
      (s, at) => `${at}、${s}を置いて`,
    ],
    en: [
      (s, at) => `Move ${s} ${at}`,
      (s, at) => `Put ${s} ${at}`,
      (s, at) => `Please put ${s} ${at}.`,
      (s, at) => `Place ${s} ${at}`,
      (s, at) => `Bring ${s} ${at}`,
      (s, at) => `Position ${s} ${at}`,
      (s, at) => `Show ${s} ${at}`,
      (s, at) => `Can you put ${s} ${at}?`,
    ],
    ko: [
      (s, at) => `${s}을 ${at} 옮겨 주세요`,
      (s, at) => `${s}을 ${at} 놓아 주세요`,
      (s, at) => `${s}을 ${at} 배치해 주세요`,
      (s, at) => `${s}을 ${at} 두세요`,
      (s, at) => `${s}을 ${at} 둬 주세요`,
      (s, at) => `${s}을 ${at} 보여 주세요`,
    ],
  };

  it.each(LANGS)('%s: is a move with every verb, or is asked about', (l) => {
    const wrong: string[] = [];
    let rows = 0;
    for (const id of SECTIONS)
      for (const ref of SECTIONS.filter((x) => x !== id))
        for (const at of PLACES[l](NAMES[l][ref]!))
          for (const scope of scopesOf(id)) {
            const [move, ...others] = VERBS[l].map((v) => v(NAMES[l][id]!, at));
            const want = outcome(decide(doc(), move!, scope, l));
            others.forEach((t, i) => {
              rows++;
              const got = outcome(decide(doc(), t, scope, l));
              // The first other verb is understood, not only refused. A section that is named by its heading may be asked about
              const known = i === 0 && id !== CTA && ref !== CTA;
              if (got !== want && (known || !got.startsWith('asks')))
                wrong.push(`${scope} ${t}: ${got.slice(0, 160)}`);
            });
          }
    expect(wrong).toEqual([]);
    expect(rows).toBeGreaterThan(1000);
  });

  it.each([
    ['ja', '特長の部品を3番目に置いて', '特長の部品を本文の部品の下に置いて'],
    [
      'en',
      'Put the features section in third place',
      'Put the features section below the text section',
    ],
    ['ko', '특징 섹션을 3번째에 놓아 주세요', '특징 섹션을 본문 섹션 아래에 놓아 주세요'],
  ] as const)('%s: only the right place passes', (l, third, below) => {
    const move = (toIndex: number) => [
      { op: 'move_section', pageId: HOME, sectionId: FEAT, toIndex },
    ];
    const heading = [
      {
        op: 'update_section',
        pageId: HOME,
        sectionId: FEAT,
        changes: { props: { heading: 'X' } },
        unset: [],
      },
    ];
    for (const [t, right] of [
      [third, 2],
      [below, 2],
    ] as const)
      for (const scope of scopesOf(FEAT)) {
        const r = decide(doc(), t, scope, l);
        if (asked(r)) throw new Error(`${scope} ${t}: ${r.reason}`);
        for (const to of [0, 2, 3]) expect(passes(r.contract, doc(), move(to))).toBe(to === right);
        expect(passes(r.contract, doc(), heading)).toBe(false);
        expect(passes(r.contract, doc(), [...move(right), ...heading])).toBe(false);
      }
  });

  it('a section that the page does not have is asked about', () => {
    for (const [l, t] of [
      ['ja', 'よくある質問の部品を2番目に置いて'],
      ['en', 'Put the FAQ section in second place'],
      ['ko', '자주 묻는 질문 섹션을 2번째에 놓아 주세요'],
    ] as const)
      expect(outcome(decide(doc(), t, ON_PAGE, l)), t).toBe('asks section_not_found');
  });

  it('parts of a section and other changes keep their own meaning', () => {
    for (const t of [
      '見出しを「A」に変えて、2つ目によくある質問の部品を追加して',
      '画像を右に置いて',
      '見出しを画像の上に置いて',
      'Put the heading above the image',
      'Put a button below the heading',
      '제목을 이미지 위에 놓아 주세요',
    ])
      expect(editIntent(t, doc()).structure, t).not.toContain('move');
  });
});

describe('which section is meant', () => {
  const UNKNOWN: Record<Loc, string[]> = {
    ja: [
      'これを2番目に移動して',
      'これを一番上に移動して',
      '部品を一番下に移動して',
      'これを2番目に置いて',
      '2番目に置いて',
      'これを隠して',
      '部品を隠して',
      'これを消して',
      '部品を削除して',
    ],
    en: [
      'Move this to second place',
      'Move it to the top',
      'Move a section to the bottom',
      'Put this in second place',
      'Hide this',
      'Hide a section',
      'Remove this',
    ],
    ko: [
      '이것을 2번째로 옮겨 주세요',
      '이것을 맨 위로 옮겨 주세요',
      '섹션을 맨 아래로 옮겨 주세요',
      '2번째에 놓아 주세요',
      '이것을 숨겨 주세요',
      '섹션을 삭제해 주세요',
    ],
  };
  it.each(LANGS)('%s: is asked when nothing says it', (l) => {
    for (const t of UNKNOWN[l])
      for (const scope of [ON_PAGE, 'site', null]) {
        const r = decide(doc(), t, scope, l);
        expect(outcome(r), `${scope} ${t}`).toBe('asks structure_target');
        // The words of the product, not the names in the code
        if (l !== 'en' && asked(r)) expect(r.question).not.toMatch(/move|hide|remove|show|add/);
      }
  });

  it('the order of all sections needs no target, and nothing else changes', () => {
    for (const [l, t] of [
      ['ja', '部品を並べ替えて'],
      ['ja', 'このページの部品を並び替えて'],
      ['en', 'Reorder the sections'],
      ['en', 'Rearrange the sections on this page'],
      ['ko', '섹션 순서를 바꿔 주세요'],
    ] as const) {
      const r = decide(doc(), t, ON_PAGE, l);
      if (asked(r)) throw new Error(`${t}: ${r.reason}`);
      const op = (o: Record<string, unknown>) => [{ pageId: HOME, ...o }];
      expect(
        passes(r.contract, doc(), op({ op: 'move_section', sectionId: CTA, toIndex: 1 })),
      ).toBe(true);
      expect(passes(r.contract, doc(), op({ op: 'remove_section', sectionId: CTA }))).toBe(false);
      expect(
        passes(
          r.contract,
          doc(),
          op({
            op: 'update_section',
            sectionId: CTA,
            changes: { props: { heading: 'X' } },
            unset: [],
          }),
        ),
      ).toBe(false);
    }
  });
});

describe('what must not be made', () => {
  /** [change, the ban with the add verb, the same ban with other verbs] */
  const BANS: Record<Loc, [change: string, add: string, others: string[]][]> = {
    ja: [
      [
        'ページを明るくして。',
        '部品は追加しないで',
        [
          '部品は作らないで',
          '新しい部品は作らないで',
          '部品を作成しないで',
          '部品は新しく作らないでください',
          'セクションは新設しないで',
        ],
      ],
      [
        'ページを明るくして。',
        'ページは追加しないで',
        ['ページは作らないで', '新しいページは作らないで', 'ページを作成しないで'],
      ],
      [
        'ページを明るくして。',
        '見出しは追加しないで',
        ['見出しは作らないで', '新しい見出しは作らないで'],
      ],
    ],
    en: [
      [
        'Make the page brighter',
        ' without adding a new section',
        [
          ' without creating a new section',
          ' without making any new sections',
          ' without building another section',
          '. Do not create a new section',
          ". Don't make another section.",
          ". Don't introduce any new sections",
        ],
      ],
      [
        'Make the page brighter',
        ' without adding a new page',
        [' without creating a new page', ". Don't make a new page", '. Never create extra pages'],
      ],
      ['Make the page brighter', '. Do not add any headings', [". Don't create any headings"]],
    ],
    ko: [
      [
        '페이지를 밝게 해 주세요. ',
        '새 섹션은 추가하지 마세요',
        ['새 섹션은 만들지 마세요', '섹션을 만들지 마세요', '섹션을 새로 만들지 마세요'],
      ],
      [
        '페이지를 밝게 해 주세요. ',
        '새 페이지는 추가하지 마세요',
        ['새 페이지는 만들지 마세요', '페이지를 생성하지 마세요'],
      ],
    ],
  };
  it.each(LANGS)('%s: is the ban of the same request with the add verb', (l) => {
    for (const [change, add, others] of BANS[l]) {
      const want = editIntent(change + add, doc()).prohibit;
      expect(want.length, change + add).toBeGreaterThan(0);
      for (const other of others)
        for (const scope of [ON_PAGE, 'site', null]) {
          const t = change + other;
          expect(editIntent(t, doc()).prohibit, t).toEqual(want);
          expect(outcome(decide(doc(), t, scope, l)), `${scope} ${t}`).toBe(
            outcome(decide(doc(), change + add, scope, l)),
          );
        }
    }
  });

  it('what is said about things that are there is no ban on new ones', () => {
    for (const t of [
      "Don't make any sections darker. Make the page calmer.",
      "Don't make the heading bigger. Make the page calmer.",
      'ページを作り直さないで。明るくして',
      '페이지를 다시 만들지 마세요. 밝게 해 주세요',
    ])
      expect(editIntent(t, doc()).prohibit, t).toEqual([]);
  });

  const ONLY_FORBIDS: Record<Loc, string[]> = {
    ja: [
      '部品を削除しないで',
      '特長の部品を削除しないで',
      '部品を追加しないで',
      '新しいページは作らないで',
      '特長を隠さないで',
      'いらない部品を削除して',
      '不要な部品を削除して',
    ],
    en: [
      "Don't remove any sections",
      "Don't remove the features section",
      "Don't create a new page",
      "Don't hide the features section",
      "Remove the sections we don't need",
    ],
    ko: [
      '섹션을 삭제하지 마세요',
      '특징 섹션을 삭제하지 마세요',
      '새 페이지는 만들지 마세요',
      '필요 없는 섹션을 삭제해 주세요',
    ],
  };
  it.each(LANGS)('%s: a request that only forbids changes nothing', (l) => {
    for (const t of ONLY_FORBIDS[l])
      for (const scope of [ON_PAGE, `section:${FEAT}`, 'site', null])
        expect(outcome(decide(doc(), t, scope, l)), `${scope} ${t}`).toMatch(/^asks /);
  });
});

describe('a section, and no field', () => {
  const OPEN: Record<Loc, ((s: string) => string)[]> = {
    ja: [
      (s) => `${s}をもっと目立たせて`,
      (s) => `${s}を短くして`,
      (s) => `${s}をもっと親しみやすくして`,
    ],
    en: [
      (s) => `Make ${s} stand out`,
      (s) => `Make ${s} shorter`,
      (s) => `Make ${s} friendlier`,
      (s) => `Give ${s} a calmer look`,
    ],
    ko: [(s) => `${s}을 더 눈에 띄게 해 주세요`, (s) => `${s}을 더 짧게 해 주세요`],
  };
  const COLORS: Record<Loc, ((s: string) => string)[]> = {
    ja: [
      (s) => `${s}を青くして`,
      (s) => `${s}を黒にしてください`,
      (s) => `${s}をグレーに変えて`,
      (s) => `${s}を落ち着いた色にして`,
      (s) => `${s}の背景を青くして`,
    ],
    en: [
      (s) => `Make ${s} blue`,
      (s) => `Turn ${s} dark red.`,
      (s) => `Change ${s} to black`,
      (s) => `Make ${s} a calmer color`,
    ],
    ko: [
      (s) => `${s}을 파랗게 해 주세요`,
      (s) => `${s}을 파란색으로 바꿔 주세요`,
      (s) => `${s}의 배경을 검게 해 주세요`,
    ],
  };
  const section = (sectionId: string, changes: Record<string, unknown>) => [
    { op: 'update_section', pageId: HOME, sectionId, changes, unset: [] },
  ];
  const blue = { style: { background: { kind: 'color', color: '#123456' } } };
  const site = (op: string, changes: Record<string, unknown>) => [
    { op, ...(op === 'update_theme' ? {} : { pageId: HOME }), changes, unset: [] },
  ];
  const OUTSIDE: [string, unknown[]][] = [
    ['the colors of the site', site('update_theme', { colors: { primary: '#123456' } })],
    ['the 3D scene', site('update_scene', { lighting: { preset: 'warm' } })],
    ['the menu', [{ op: 'set_navigation', items: doc().navigation.items.slice(0, 1) }]],
    ['the title of the page', site('update_page', { title: 'X' })],
  ];

  it.each(LANGS)('%s: nothing outside of the section changes', (l) => {
    for (const id of SECTIONS)
      for (const form of OPEN[l])
        for (const scope of [ON_PAGE, 'site', null]) {
          const t = form(NAMES[l][id]!);
          const r = decide(doc(), t, scope, l);
          if (asked(r)) {
            // Only for a section that is named by its heading
            expect(id, `${scope} ${t}: ${r.reason}`).toBe(CTA);
            continue;
          }
          const ok = (ops: unknown[]) => passes(r.contract, doc(), ops);
          const say = (what: string) => `${scope} ${t} <- ${what}`;
          expect(ok(section(id, { props: { heading: 'X' } })), say('wording')).toBe(true);
          expect(ok(section(id, blue)), say('its own color')).toBe(false);
          for (const other of SECTIONS.filter((x) => x !== id)) {
            expect(ok(section(other, { props: { heading: 'X' } })), say(other)).toBe(false);
            expect(ok(section(other, blue)), say(other)).toBe(false);
          }
          for (const [what, ops] of OUTSIDE) expect(ok(ops), say(what)).toBe(false);
          expect(ok([{ op: 'remove_section', pageId: HOME, sectionId: id }]), say('gone')).toBe(
            false,
          );
          const hide = {
            op: 'set_section_layout',
            pageId: HOME,
            sectionId: id,
            device: 'mobile',
            layout: { hidden: true },
          };
          expect(ok([hide]), say('hidden')).toBe(false);
        }
  });

  it.each(LANGS)('%s: the color of one section is set by hand', (l) => {
    for (const id of SECTIONS)
      for (const form of COLORS[l])
        for (const scope of scopesOf(id)) {
          const t = form(NAMES[l][id]!);
          const got = outcome(decide(doc(), t, scope, l));
          if (id === CTA) expect(got, `${scope} ${t}`).toMatch(/^asks /);
          else expect(got, `${scope} ${t}`).toBe('asks outside_named_section');
        }
  });

  it('the color and the size of a text are not its wording', () => {
    const LOOK: Record<Loc, string[]> = {
      ja: [
        '見出しを青くして',
        '見出しを青色にして',
        '見出しを大きくして',
        '見出しを太字にして',
        'ボタンを赤くして',
        'ボタンを大きくして',
        '小見出しをグレーにして',
      ],
      en: [
        'Make the heading blue',
        'Turn the heading dark red',
        'Make the heading bigger',
        'Make the button red',
        'Make the button bigger, please',
      ],
      ko: [
        '제목을 파랗게 해 주세요',
        '제목을 파란색으로 바꿔 주세요',
        '제목을 크게 해 주세요',
        '버튼을 빨갛게 해 주세요',
      ],
    };
    const WORDING: Record<Loc, string[]> = {
      ja: [
        '見出しを「青い光」に変えて',
        '見出しを青い光に変えて',
        '見出しを大きく変えて',
        '青い見出しを短くして',
        '見出しを面白くして',
      ],
      en: [
        'Change the heading to "Blue light"',
        'Change the heading to Blue Light',
        'Shorten the blue heading',
      ],
      ko: [
        '제목을 "파란 빛"으로 바꿔 주세요',
        '제목을 크게 바꿔 주세요',
        '파란 제목을 짧게 해 주세요',
      ],
    };
    for (const l of LANGS) {
      for (const t of LOOK[l])
        for (const scope of scopesOf(HERO))
          expect(outcome(decide(doc(), t, scope, l)), `${scope} ${t}`).toBe('asks look_by_hand');
      for (const t of WORDING[l])
        for (const scope of scopesOf(HERO)) {
          const r = decide(doc(), t, scope, l);
          expect(asked(r) ? r.reason : r.contract.permit, `${scope} ${t}`).toEqual([
            `pages[${HOME}].sections[${HERO}].props.heading`,
          ]);
        }
    }
  });

  it('a request about the page itself is not limited to a section that it mentions', () => {
    for (const [l, t] of [
      ['ja', '特長が伝わるようにページを整えて'],
      ['ja', '全体を明るくして、特長を目立たせて'],
      ['en', 'Make this page calmer and tidier'],
      ['ko', '이 페이지를 더 차분하게 정리해 주세요'],
    ] as const) {
      const r = decide(doc(), t, ON_PAGE, l);
      if (asked(r)) throw new Error(`${t}: ${r.reason}`);
      expect(r.contract.permit, t).toBeNull();
    }
    // The page only says where the section is
    for (const [l, t] of [
      ['ja', 'トップページの特長を短くして'],
      ['en', 'Make the features section on the home page shorter'],
    ] as const) {
      const r = decide(doc(), t, ON_PAGE, l);
      expect(asked(r) ? r.reason : r.contract.permit?.every((p) => p.includes(FEAT)), t).toBe(true);
    }
  });
});
