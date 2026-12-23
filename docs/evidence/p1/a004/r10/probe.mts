// 使い方：tsx probe.mts <apps/web の root>
// P1-A-004 の 10 回目：足す要素の文言の義務（数・項目の文言）。依頼ごとに resolveEditContract の契約を作り、同じ文書・
// 同じ候補で contractViolations を照らし合わせる。開発用の固定のサイトの製品ページ（よくある質問・特長のない）に足す
const [root] = process.argv.slice(2);
const { editIntent } = await import(`${root}/src/server/ai/p1/intent.ts`);
const C = await import(`${root}/src/server/ai/p1/contract.ts`);
const { editFixtureDoc } = await import(`${root}/src/server/ai/fixtures.ts`);
const PROD = 'pg_prod000001';
type Cand = [string, (d: any) => void];

function run(name: string, text: string, scope: string[] | null, cands: Cand[]) {
  const doc = editFixtureDoc();
  const intent = editIntent(text);
  const located = [`page:${PROD}`];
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
  console.log(' literals', JSON.stringify(r.contract.literals));
  for (const [cn, f] of cands) {
    const after = structuredClone(doc);
    f(after);
    const v = C.contractViolations(r.contract, doc, after);
    const why = v
      .map((x: any) => `${x.kind}@${x.path}`)
      .slice(0, 3)
      .join(',');
    console.log(`  ${v.length ? 'REJECT' : 'ACCEPT'} ${cn}${v.length ? ' ' + why : ''}`);
  }
}

const pg = (d: any) => d.pages.find((p: any) => p.id === PROD);
const faq = (d: any, id: string, h: string, q = 'Q') =>
  pg(d).sections.push({
    id,
    type: 'faq',
    props: {
      heading: h,
      items: [{ id: `itm_${id.slice(4, 14)}`, question: q, answer: 'A' }],
    },
  });
const feat = (d: any, id: string, h: string) =>
  pg(d).sections.push({
    id,
    type: 'features',
    props: {
      heading: h,
      items: [{ id: `itm_${id.slice(4, 14)}`, title: 'T', body: 'B' }],
    },
  });
const twoFaq =
  (a: string, b: string): Cand[1] =>
  (d) => {
    faq(d, 'sec_newfaq0001', a);
    faq(d, 'sec_newfaq0002', b);
  };
const S = [`page:${PROD}`];
const scopes = [
  ['scope=prod', S],
  ['no scope', null],
] as const;

// 指摘 1・2：同じ文言の 2 つの義務（2 つの節／2 つを足す 1 つの述語）
for (const [n, t] of [
  ['R1 en', 'Add a FAQ section named "Alpha" and add a FAQ section named "Alpha"'],
  [
    'R1 ja',
    '製品ページに「アルファ」というよくある質問の部品を追加して。製品ページに「アルファ」というよくある質問の部品を追加して。',
  ],
  [
    'R1 ko',
    '제품 페이지에 "알파"라는 자주 묻는 질문 섹션을 추가해 주세요. 제품 페이지에 "알파"라는 자주 묻는 질문 섹션을 추가해 주세요.',
  ],
  ['R2 en', 'Add two FAQ sections named "Alpha"'],
  ['R2 ja', '製品ページに「アルファ」というよくある質問の部品を 2 つ追加して。'],
  ['R2 ko', '제품 페이지에 "알파"라는 자주 묻는 질문 섹션을 2개 추가해 주세요.'],
] as const) {
  const a = n.endsWith('ja') ? 'アルファ' : n.endsWith('ko') ? '알파' : 'Alpha';
  for (const [sn, sc] of scopes)
    run(`${n} ${sn}`, t, sc as any, [
      ['correct (both a)', twoFaq(a, a)],
      ['only one a', twoFaq(a, 'Other')],
      ['neither a', twoFaq('Other', 'Other2')],
    ]);
}

// 指摘 3：種類の違う 2 つの、項目の文言（見出し）の追加。R3s は 1 つだけの追加（契約を作る対照）
for (const [n, t, a, b] of [
  [
    'R3 en',
    'Add a FAQ section with heading "Alpha" and add a features section with heading "Beta"',
    'Alpha',
    'Beta',
  ],
  [
    'R3 ja',
    '製品ページに見出しが「アルファ」のよくある質問の部品を追加して。製品ページに見出しが「ベータ」の特長の部品を追加して。',
    'アルファ',
    'ベータ',
  ],
  [
    'R3 ko',
    '제품 페이지에 제목이 "알파"인 자주 묻는 질문 섹션을 추가해 주세요. 제품 페이지에 제목이 "베타"인 특징 섹션을 추가해 주세요.',
    '알파',
    '베타',
  ],
  ['R3s en', 'Add a FAQ section with heading "Alpha"', 'Alpha', ''],
  ['R3s ja', '製品ページに見出しが「アルファ」のよくある質問の部品を追加して', 'アルファ', ''],
] as const) {
  for (const [sn, sc] of scopes)
    run(`${n} ${sn}`, t, sc as any, [
      [
        'correct',
        (d) => {
          faq(d, 'sec_newfaq0001', a);
          if (b) feat(d, 'sec_newfea0001', b);
        },
      ],
      [
        b ? 'swapped' : 'wording in the question, not the heading',
        (d) => {
          if (b) {
            faq(d, 'sec_newfaq0001', b);
            feat(d, 'sec_newfea0001', a);
          } else faq(d, 'sec_newfaq0001', 'Other', a);
        },
      ],
      [
        'missing',
        (d) => {
          faq(d, 'sec_newfaq0001', 'Other');
          if (b) feat(d, 'sec_newfea0001', 'Other2');
        },
      ],
    ]);
}

// 対照：文言のない複数の追加、1 つの名前付きの追加と文言のない追加（契約を作る）
for (const [n, t, a] of [
  ['C1 en', 'Add two FAQ sections', ''],
  ['C2 en', 'Add a FAQ section and add a FAQ section', ''],
  ['C3 en', 'Add a FAQ section named "Alpha" and add a FAQ section', 'Alpha'],
  ['C4 en', 'Add a FAQ section with heading "Alpha" and add a FAQ section', 'Alpha'],
] as const)
  for (const [sn, sc] of scopes)
    run(`${n} ${sn}`, t, sc as any, [
      ['correct', twoFaq(a || 'One', 'Two')],
      ['three sections', (d) => (twoFaq(a || 'One', 'Two')(d), faq(d, 'sec_newfaq0003', 'Three'))],
      ...(a ? ([['wording missing', twoFaq('One', 'Two')]] as Cand[]) : []),
    ]);
