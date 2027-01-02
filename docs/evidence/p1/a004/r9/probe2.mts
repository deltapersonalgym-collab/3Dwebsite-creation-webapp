// 使い方：tsx probe2.mts <apps/web の root>（9 回目の追加の監査 B・C と A の行き先）
const [root] = process.argv.slice(2);
const { editIntent } = await import(`${root}/src/server/ai/p1/intent.ts`);
const C = await import(`${root}/src/server/ai/p1/contract.ts`);
const { editFixtureDoc } = await import(`${root}/src/server/ai/fixtures.ts`);
const HOME = 'pg_home000001',
  PROD = 'pg_prod000001',
  CONT = 'pg_cont000001',
  HERO = 'sec_hero000001',
  TEXT = 'sec_text000001',
  FEAT = 'sec_feat000001';
function base() {
  const doc = editFixtureDoc();
  // CTA の部品をトップの末尾に足す（B4 の 2 つ目）
  doc.pages[0].sections.push({
    id: 'sec_ctas000001',
    type: 'cta',
    props: {
      heading: 'お問い合わせ',
      primaryCta: { label: '資料を請求', action: { type: 'page', pageId: CONT } },
    },
  } as any);
  return doc;
}
function run(
  name: string,
  text: string,
  scope: string[] | null,
  located: string[],
  cands: [string, (d: any) => void][],
  allowedPaths: string[] | null = null,
  prep?: (d: any) => void,
) {
  const doc = base();
  prep?.(doc);
  const intent = editIntent(text);
  const loc = /[가-힣]/.test(text) ? 'ko' : /[぀-ヿ一-鿿]/.test(text) ? 'ja' : 'en';
  const pf = C.resolvePageFocus(intent, {
    userScope: scope,
    focus: located,
    doc,
    responseLocale: loc,
  });
  console.log(
    `\n=== ${name}: ${text}${allowedPaths ? `  allowedPaths=${allowedPaths}` : ''}  scope=${scope}`,
  );
  if ('question' in pf) {
    console.log(' ASK(focus)', pf.reason);
    return;
  }
  const r = C.resolveEditContract(intent, {
    userScope: scope,
    allowedPaths,
    focus: pf.focus ?? located,
    located,
    doc,
    responseLocale: loc,
    contentLocale: loc,
  });
  if ('question' in r) {
    console.log(' ASK', r.reason, '|', r.question.slice(0, 140));
    return;
  }
  const c = r.contract;
  console.log(
    ' permit',
    JSON.stringify(c.permit),
    '\n membership',
    JSON.stringify(c.membership),
    '\n presence',
    JSON.stringify(c.presence),
    '\n values',
    JSON.stringify(c.values),
    '\n positions',
    JSON.stringify(c.positions),
    '\n literals',
    JSON.stringify(c.literals),
  );
  for (const [cn, f] of cands) {
    const after = structuredClone(doc);
    f(after);
    const v = C.contractViolations(c, doc, after);
    console.log(
      `  ${v.length ? 'REJECT' : 'ACCEPT'} ${cn}${
        v.length
          ? ' ' +
            v
              .map((x: any) => `${x.kind}@${x.path}`)
              .slice(0, 4)
              .join(',')
          : ''
      }`,
    );
  }
}
const pg = (d: any, id: string) => d.pages.find((p: any) => p.id === id);
const sec = (d: any, p: string, s: string) => pg(d, p).sections.find((x: any) => x.id === s);
const scene = (d: any, p: string) => pg(d, p).scene;
const nav = (d: any, id: string, label: string, pageId: string) =>
  d.navigation.items.push({ id, label, pageId });
const S = [`page:${HOME}`];
// A3
run(
  'A3 nav destinations',
  'Add a navigation item linking to the homepage and add a navigation item linking to the product page',
  null,
  S,
  [
    [
      'correct',
      (d) => {
        nav(d, 'nav_new0000001', 'Home', HOME);
        nav(d, 'nav_new0000002', 'Product', PROD);
      },
    ],
    [
      'both to homepage (wrong)',
      (d) => {
        nav(d, 'nav_new0000001', 'Home', HOME);
        nav(d, 'nav_new0000002', 'Home 2', HOME);
      },
    ],
    [
      'only one (wrong)',
      (d) => {
        nav(d, 'nav_new0000001', 'Home', HOME);
      },
    ],
  ],
);
// B1
const speedUp = (d: any) => {
  scene(d, PROD).motion.rotateSpeed = scene(d, PROD).motion.rotateSpeed + 2;
};
const brighter = (d: any) => {
  scene(d, PROD).lighting.intensity = (scene(d, PROD).lighting.intensity ?? 1) + 0.5;
};
run(
  'B1 trends',
  'Make the product page 3D rotation faster and make the product page 3D lighting brighter',
  null,
  S,
  [
    [
      'both (correct)',
      (d) => {
        speedUp(d);
        brighter(d);
      },
    ],
    ['rotation only (wrong)', speedUp],
    ['lighting only (wrong)', brighter],
  ],
);
run('B1 ja', '製品ページの3Dの回転を速くして、製品ページの3Dの照明を明るくして', null, S, [
  [
    'both (correct)',
    (d) => {
      speedUp(d);
      brighter(d);
    },
  ],
  ['rotation only (wrong)', speedUp],
]);
// B2
const moveHeroBelowText = (d: any) => {
  const s = pg(d, HOME).sections;
  const [h] = s.splice(0, 1);
  s.splice(s.findIndex((x: any) => x.id === TEXT) + 1, 0, h);
};
run(
  'B2 position + heading',
  'Move the hero below the text section and change the hero heading to "New Light"',
  S,
  S,
  [
    [
      'both (correct)',
      (d) => {
        moveHeroBelowText(d);
        sec(d, HOME, HERO).props.heading = 'New Light';
      },
    ],
    [
      'heading only (wrong)',
      (d) => {
        sec(d, HOME, HERO).props.heading = 'New Light';
      },
    ],
    ['move only (wrong)', moveHeroBelowText],
  ],
);
run(
  'B2 position already holds + heading',
  'Move the hero below the text section and change the hero heading to "New Light"',
  S,
  S,
  [
    [
      'heading only (position already holds: correct)',
      (d) => {
        sec(d, HOME, HERO).props.heading = 'New Light';
      },
    ],
  ],
  null,
  moveHeroBelowText,
);
// B3
run(
  'B3 remove image + heading',
  'Remove the hero image and change the hero heading to "New Light"',
  S,
  S,
  [
    [
      'both (correct)',
      (d) => {
        delete sec(d, HOME, HERO).props.media;
        sec(d, HOME, HERO).props.heading = 'New Light';
      },
    ],
    [
      'heading only (wrong)',
      (d) => {
        sec(d, HOME, HERO).props.heading = 'New Light';
      },
    ],
  ],
  null,
  (d) => {
    sec(d, HOME, HERO).props.media = { assetId: 'ast_000000000001', alt: 'x' };
  },
);
run(
  'B3 add image + heading',
  'Add a hero image and change the hero heading to "New Light"',
  S,
  S,
  [
    [
      'both (correct)',
      (d) => {
        sec(d, HOME, HERO).props.media = { assetId: 'ast_000000000001', alt: 'x' };
        sec(d, HOME, HERO).props.heading = 'New Light';
      },
    ],
    [
      'heading only (wrong)',
      (d) => {
        sec(d, HOME, HERO).props.heading = 'New Light';
      },
    ],
  ],
  null,
  (d) => {
    delete sec(d, HOME, HERO).props.media;
  },
);
// B4
const rm = (d: any, id: string) => {
  const s = pg(d, HOME).sections;
  s.splice(
    s.findIndex((x: any) => x.id === id),
    1,
  );
};
run(
  'B4 remove section + heading',
  'Remove the text section and change the hero heading to "New Light"',
  S,
  S,
  [
    [
      'both (correct)',
      (d) => {
        rm(d, TEXT);
        sec(d, HOME, HERO).props.heading = 'New Light';
      },
    ],
    [
      'heading only (wrong)',
      (d) => {
        sec(d, HOME, HERO).props.heading = 'New Light';
      },
    ],
  ],
);
run(
  'B4 two removals',
  'Remove the homepage text section and remove the homepage CTA section',
  S,
  S,
  [
    [
      'both (correct)',
      (d) => {
        rm(d, TEXT);
        rm(d, 'sec_ctas000001');
      },
    ],
    [
      'text only (wrong)',
      (d) => {
        rm(d, TEXT);
      },
    ],
  ],
);
// C
run(
  'C allowedPaths drops subheading',
  'Change the hero heading to "New Light" and change the hero subheading to "New Description"',
  [`section:${HERO}`],
  [`section:${HERO}`],
  [
    [
      'heading only (wrong)',
      (d) => {
        sec(d, HOME, HERO).props.heading = 'New Light';
      },
    ],
  ],
  ['props.heading'],
);
