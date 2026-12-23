// 使い方：tsx probe.mts <apps/web の root>（9 回目：追加の種類と文言の結び付け）
const [root] = process.argv.slice(2);
const { editIntent } = await import(`${root}/src/server/ai/p1/intent.ts`);
const C = await import(`${root}/src/server/ai/p1/contract.ts`);
const { editFixtureDoc } = await import(`${root}/src/server/ai/fixtures.ts`);
const HOME = 'pg_home000001',
  PROD = 'pg_prod000001',
  CONT = 'pg_cont000001';
function run(
  name: string,
  text: string,
  scope: string[] | null,
  located: string[],
  cands: [string, (d: any) => void][],
) {
  const doc = editFixtureDoc();
  const intent = editIntent(text);
  const loc = /[가-힣]/.test(text) ? 'ko' : /[぀-ヿ一-鿿]/.test(text) ? 'ja' : 'en';
  const pf = C.resolvePageFocus(intent, {
    userScope: scope,
    focus: located,
    doc,
    responseLocale: loc,
  });
  console.log(`\n=== ${name}: ${text}\n clauses=${intent.clauses?.length ?? 0}`);
  if ('question' in pf) {
    console.log(' ASK(focus)', pf.reason);
    return;
  }
  const r = C.resolveEditContract(intent, {
    userScope: scope,
    allowedPaths: null,
    focus: pf.focus ?? located,
    located,
    doc,
    responseLocale: loc,
    contentLocale: loc,
  });
  if ('question' in r) {
    console.log(' ASK', r.reason, '|', r.question.slice(0, 120));
    return;
  }
  console.log(' membership', JSON.stringify(r.contract.membership));
  for (const [cn, f] of cands) {
    const after = structuredClone(doc);
    f(after);
    const v = C.contractViolations(r.contract, doc, after);
    console.log(
      `  ${v.length ? 'REJECT' : 'ACCEPT'} ${cn}${
        v.length
          ? ' ' +
            v
              .map((x: any) => `${x.kind}@${x.path}`)
              .slice(0, 3)
              .join(',')
          : ''
      }`,
    );
  }
}
const pg = (d: any, id: string) => d.pages.find((p: any) => p.id === id);
const faq = (d: any, id: string, h: string) =>
  pg(d, HOME).sections.push({
    id,
    type: 'faq',
    props: { heading: h, items: [{ id: `itm_${id.slice(4, 14)}`, q: 'Q', a: 'A' }] },
  });
const feat = (d: any, id: string, h: string) =>
  pg(d, HOME).sections.push({
    id,
    type: 'features',
    props: { heading: h, items: [{ id: `itm_${id.slice(4, 14)}`, title: 'T', body: 'B' }] },
  });
const text = (d: any, id: string, h: string) =>
  pg(d, HOME).sections.push({ id, type: 'text', props: { heading: h, body: 'Body' } });
const S = [`page:${HOME}`];
const named: Record<string, string> = {
  en: 'Add a FAQ section named "Alpha" and add a features section named "Beta"',
  ja: 'トップに「アルファ」というよくある質問の部品を追加して。トップに「ベータ」という特長の部品を追加して。',
  ko: '홈페이지에 "알파"라는 자주 묻는 질문 섹션을 추가해 주세요. 홈페이지에 "베타"라는 특징 섹션을 추가해 주세요.',
};
const A: Record<string, [string, string]> = {
  en: ['Alpha', 'Beta'],
  ja: ['アルファ', 'ベータ'],
  ko: ['알파', '베타'],
};
for (const l of ['en', 'ja', 'ko']) {
  const [a, b] = A[l]!;
  for (const [sn, sc] of [
    ['scope=home', S],
    ['no scope', null],
  ] as const)
    run(`F ${l} ${sn}`, named[l]!, sc as any, S, [
      [
        'correct (FAQ=a, features=b)',
        (d) => {
          faq(d, 'sec_newfaq0001', a);
          feat(d, 'sec_newfea0001', b);
        },
      ],
      [
        'swapped (FAQ=b, features=a)',
        (d) => {
          faq(d, 'sec_newfaq0001', b);
          feat(d, 'sec_newfea0001', a);
        },
      ],
      [
        'both on FAQ, features unnamed',
        (d) => {
          faq(d, 'sec_newfaq0001', a);
          pg(d, HOME).sections.at(-1).props.items[0].q = b;
          feat(d, 'sec_newfea0001', 'X');
        },
      ],
    ]);
}
run(
  'V1 one predicate',
  'Add a FAQ section named "Alpha" and a features section named "Beta"',
  S,
  S,
  [
    [
      'correct',
      (d) => {
        faq(d, 'sec_newfaq0001', 'Alpha');
        feat(d, 'sec_newfea0001', 'Beta');
      },
    ],
    [
      'swapped',
      (d) => {
        faq(d, 'sec_newfaq0001', 'Beta');
        feat(d, 'sec_newfea0001', 'Alpha');
      },
    ],
  ],
);
run('V2 typed named + untyped', 'Add a FAQ section named "Alpha" and add a section', S, S, [
  [
    'correct',
    (d) => {
      faq(d, 'sec_newfaq0001', 'Alpha');
      text(d, 'sec_newtxt0001', 'Other');
    },
  ],
  [
    'text named Alpha, FAQ unnamed',
    (d) => {
      faq(d, 'sec_newfaq0001', 'FAQ');
      text(d, 'sec_newtxt0001', 'Alpha');
    },
  ],
]);
run(
  'V3 same type twice named',
  'Add a FAQ section named "Alpha" and add a FAQ section named "Beta"',
  S,
  S,
  [
    [
      'correct',
      (d) => {
        faq(d, 'sec_newfaq0001', 'Alpha');
        faq(d, 'sec_newfaq0002', 'Beta');
      },
    ],
    [
      'one FAQ carries both',
      (d) => {
        faq(d, 'sec_newfaq0001', 'Alpha');
        pg(d, HOME).sections.at(-1).props.items[0].q = 'Beta';
        faq(d, 'sec_newfaq0002', 'X');
      },
    ],
  ],
);
run('V4 positive: typed + untyped no text', 'Add a FAQ section and add a section', S, S, [
  [
    'faq + text',
    (d) => {
      faq(d, 'sec_newfaq0001', 'FAQ');
      text(d, 'sec_newtxt0001', 'T');
    },
  ],
  [
    'two text (wrong)',
    (d) => {
      text(d, 'sec_newtxt0001', 'A');
      text(d, 'sec_newtxt0002', 'B');
    },
  ],
]);
run('V5 positive: single named FAQ', 'Add a FAQ section named "Alpha"', S, S, [
  [
    'correct',
    (d) => {
      faq(d, 'sec_newfaq0001', 'Alpha');
    },
  ],
  [
    'wrong name',
    (d) => {
      faq(d, 'sec_newfaq0001', 'Beta');
    },
  ],
]);
const addPage = (d: any, id: string, kind: string, title: string, navTo = id) => {
  d.pages.push({ id, kind, title, slug: id.slice(3, 10), sections: [] });
  d.navigation.items.push({ id: `nav_${id.slice(3)}`, label: title, pageId: navTo });
};
run(
  'V6 pages two clauses named',
  'Add a case study page named "Alpha" and add an about page named "Beta"',
  null,
  S,
  [
    [
      'correct',
      (d) => {
        addPage(d, 'pg_newcase0001', 'case', 'Alpha');
        addPage(d, 'pg_newabou0001', 'about', 'Beta');
      },
    ],
    [
      'swapped',
      (d) => {
        addPage(d, 'pg_newcase0001', 'case', 'Beta');
        addPage(d, 'pg_newabou0001', 'about', 'Alpha');
      },
    ],
  ],
);
run(
  'V7 pages one predicate named',
  'Add a case study page named "Alpha" and an about page named "Beta"',
  null,
  S,
  [
    [
      'correct',
      (d) => {
        addPage(d, 'pg_newcase0001', 'case', 'Alpha');
        addPage(d, 'pg_newabou0001', 'about', 'Beta');
      },
    ],
    [
      'swapped',
      (d) => {
        addPage(d, 'pg_newcase0001', 'case', 'Beta');
        addPage(d, 'pg_newabou0001', 'about', 'Alpha');
      },
    ],
  ],
);
const nav = (d: any, id: string, label: string, pageId: string) =>
  d.navigation.items.push({ id, label, pageId });
run(
  'V8 nav two clauses targets',
  'Add a menu item for the product page and add a menu item for the contact page',
  null,
  S,
  [
    [
      'correct',
      (d) => {
        nav(d, 'nav_new0000001', 'P', PROD);
        nav(d, 'nav_new0000002', 'C', CONT);
      },
    ],
    [
      'both to product',
      (d) => {
        nav(d, 'nav_new0000001', 'P', PROD);
        nav(d, 'nav_new0000002', 'C', PROD);
      },
    ],
  ],
);
run(
  'V9 nav named labels',
  'Add a menu item named "Alpha" for the product page and add a menu item named "Beta" for the contact page',
  null,
  S,
  [
    [
      'correct',
      (d) => {
        nav(d, 'nav_new0000001', 'Alpha', PROD);
        nav(d, 'nav_new0000002', 'Beta', CONT);
      },
    ],
    [
      'swapped labels',
      (d) => {
        nav(d, 'nav_new0000001', 'Beta', PROD);
        nav(d, 'nav_new0000002', 'Alpha', CONT);
      },
    ],
  ],
);
run('V10 one predicate two typed no names', 'Add a FAQ section and a features section', S, S, [
  [
    'correct',
    (d) => {
      faq(d, 'sec_newfaq0001', 'F');
      feat(d, 'sec_newfea0001', 'G');
    },
  ],
  [
    'two faq',
    (d) => {
      faq(d, 'sec_newfaq0001', 'F');
      faq(d, 'sec_newfaq0002', 'G');
    },
  ],
]);
