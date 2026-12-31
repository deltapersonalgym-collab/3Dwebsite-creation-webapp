import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  createExtensionBlockSection,
  createPage,
  createScene,
  createSection,
  createStarterDocument,
  sourceHash,
  type BasicSectionType,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import type { AssetVersion, PublishCheck } from '@/server/db/schema';
import type { ExtensionCheckState } from '@/server/extensions/blocks';
import {
  iconChecks,
  runPublishChecks,
  type AssetLookupEntry,
  type CheckFact,
} from '@/server/publish/checks';
import { publish } from '@/i18n/messages/publish';
import { translatorFor } from '@/server/texts';
import { serverText } from './server-text';

const uuid = (n: number) => `${n}`.repeat(8) + '-1111-4111-8111-111111111111';
const [GONE, MODEL, PICTURE] = [uuid(1), uuid(2), uuid(3)];
const [DRAWING, HUGE] = [uuid(4), uuid(5)];
const entry = (id: string, kind: 'model' | 'image'): AssetLookupEntry => ({
  asset: { id, name: `own-${kind}`, kind, rights: 'unknown', currentVersion: 1, deletedAt: null },
  versions: new Map([[1, {} as AssetVersion]]),
});
const svg = (id: string, size: number): AssetLookupEntry => ({
  ...entry(id, 'image'),
  versions: new Map([[1, { contentType: 'image/svg+xml', size } as AssetVersion]]),
});
const files = new Map([
  [MODEL, entry(MODEL, 'model')],
  [PICTURE, entry(PICTURE, 'image')],
  [DRAWING, svg(DRAWING, 40)],
  [HUGE, svg(HUGE, 2 ** 21)],
]);
/** Nothing that a customer wrote is in Japanese, so whatever Japanese is left comes from us */
const start = (): SiteDocument => {
  const doc = createStarterDocument({ name: 'Acme' });
  doc.pages = [{ ...doc.pages[0]!, title: 'Start', sections: [] }];
  doc.navigation.items = [];
  return doc;
};
const section = <T extends BasicSectionType>(type: T) =>
  createSection(type, 'en') as Extract<Section, { type: T }>;
const page = (kind: 'product' | 'service', title: string) => ({
  ...createPage({ kind, title, slug: title.toLowerCase() }),
  sections: [],
});
const block = (name: string, extensionId: string, blockId = 'form', text = 'Call us') => {
  const made = createExtensionBlockSection({ extensionId, blockId, name });
  if (made.type === 'extension_block') made.props.fallback = { text };
  return made;
};

const extensions: ExtensionCheckState = new Map(
  (
    [
      ['com.example.off', 'disabled', ['pages.embed']],
      ['com.example.silent', 'active', []],
      ['com.example.booking', 'active', ['pages.embed']],
    ] as const
  ).map(([id, state, permissions]) => [
    id,
    {
      name: id.split('.').at(-1)!,
      state,
      permissions: [...permissions],
      blocks: new Map([
        ['form', { settings: [{ key: 'url', label: 'URL', type: 'url', required: true }] }],
      ]),
    },
  ]),
) as never;

/** Documents that together have everything the checks look for */
async function everything(): Promise<PublishCheck[]> {
  const files3d = start();
  files3d.theme.logo = { assetId: GONE };
  files3d.theme.icon = { assetId: PICTURE, version: 9 };
  files3d.pages[0]!.scene = {
    ...createScene('product_turntable', 'Acme'),
    objects: undefined,
    model: { ...createScene('product_turntable', 'Acme').model!, asset: { assetId: MODEL } },
    fallbackImage: { assetId: MODEL },
  };

  const search = start();
  search.pages[0]!.seo = { noindex: true };
  const seo = { title: 'A very long title '.repeat(4).trim(), description: 'The same' };
  const hidden = { ...page('service', 'Hidden'), seo: { noindex: true } };
  search.pages.push(
    { ...page('service', 'First'), seo },
    { ...page('product', 'Second'), seo },
    hidden,
  );
  search.navigation.items = [{ id: 'nav_test000001', label: 'Hidden', pageId: hidden.id }];

  const facts = start();
  const specs = section('specs');
  specs.factKeys = ['gone', 'open', 'refused'];
  specs.props.rows = [{ id: 'itm_test000001', label: 'Weight', value: '3 kg', factKey: 'weight' }];
  facts.pages[0]!.sections = [specs];
  const known: CheckFact[] = [
    { key: 'open', label: 'Hours', value: '9-17', status: 'unverified', category: 'company' },
    { key: 'refused', label: 'Award', value: 'Best', status: 'rejected', category: 'company' },
    { key: 'weight', label: 'Weight', value: '4 kg', status: 'verified', category: 'offering' },
  ];

  const links = start();
  const back = section('cta');
  back.props.primary = { label: 'Top', action: { type: 'page', pageId: links.pages[0]!.id } };
  links.pages[0]!.sections = [section('cta'), back];

  const forms = start();
  const request = section('contact_form');
  request.props.purpose = 'document_request';
  forms.pages[0]!.sections = [request];
  const nameless = structuredClone(forms);
  const form = nameless.pages[0]!.sections[0] as typeof request;
  form.props.fields = form.props.fields.filter((f) => f.type !== 'email');

  const blocks = start();
  blocks.pages[0]!.sections = [
    block('Empty', 'com.example.booking', 'form', ''),
    block('Missing', 'com.example.missing'),
    block('Off', 'com.example.off'),
    block('Silent', 'com.example.silent'),
    block('Unknown', 'com.example.booking', 'other'),
  ];

  const words = start();
  words.meta.languages = [{ lang: 'ko', publish: true }];
  words.glossary = [
    { id: 'itm_test000002', term: 'Ring', mode: 'keep' },
    { id: 'itm_test000003', term: 'Light', mode: 'fixed', translations: { ko: 'LICHT' } },
  ];
  words.pages[0]!.title = 'Ring Light R1';
  const key = `page:${words.pages[0]!.id}.title`;
  const kept = (s: 'approved' | 'draft', v: string, h = sourceHash('Ring Light R1')) => {
    const doc = structuredClone(words);
    doc.translations = { ko: { [key]: { v, s, h } } } as never;
    return doc;
  };

  const check = (doc: SiteDocument, email = 0, sections: string[] = []) =>
    runPublishChecks(
      doc,
      (id) => files.get(id),
      known,
      { notifyEmails: 0, waitingEmails: email, webhook: false, documentSections: sections },
      extensions,
    );
  const broken = { ...start(), pages: [] } as SiteDocument;
  const drawn = [DRAWING, HUGE].map((assetId) => {
    const doc = start();
    doc.theme.icon = { assetId };
    return iconChecks(
      doc,
      (id) => files.get(id),
      async () => ({ body: Buffer.from('<svg><text>A</text></svg>') }),
    );
  });
  return [
    ...(await Promise.all(drawn)).flat(),
    ...[broken, files3d, search, facts, links, forms, blocks].flatMap((d) => check(d)),
    ...check(nameless, 1, [request.id]),
    ...[words, kept('draft', 'KO 77'), kept('approved', 'KO R1', 'old')].flatMap((d) => check(d)),
  ];
}

const server = path.resolve(import.meta.dirname, '../../../../../../server');
const source = (file: string) => readFileSync(path.join(server, file), 'utf8');

describe('what the server says about domains and publications', () => {
  it.each([
    [
      'domainError',
      ['services/domains.ts', 'domains/certs.ts'],
      /'((?:cert|dns|https)_\w+)',|code: '(\w+)'/g,
    ],
    ['pubError', ['services/publish-build.ts'], /code: '(\w+)'/g],
  ] as const)('has a text for every code of %s', (texts, files, code) => {
    const codes = files.flatMap((f) => [...source(f).matchAll(code)].map((m) => m[1] ?? m[2]!));
    expect(codes.length).toBeGreaterThan(5);
    expect(codes.filter((c) => !Object.hasOwn(publish.ja[texts], c))).toEqual([]);
  });
});

describe('the checks before publishing in other languages', async () => {
  const checks = await everything();

  it('covers every code that the server knows', () => {
    const codes = ['publish/checks.ts', 'extensions/blocks.ts'].flatMap((file) =>
      source(file)
        .split('\n')
        .filter((line) => /^\s*code: /.test(line))
        .flatMap((line) => [...line.matchAll(/'(\w+_\w+)'/g)].map((m) => m[1]!)),
    );
    expect(codes.length).toBeGreaterThan(25);
    const seen = new Set(checks.map((c) => c.code));
    expect(codes.filter((c) => !seen.has(c))).toEqual([]);
    for (const kind of ['figure_missing', 'figure_added', 'glossary_keep', 'glossary_fixed'])
      expect(seen).toContain(`translation_${kind}`);
    for (const kind of ['large', 'parts']) expect(seen).toContain(`icon_svg_${kind}`);
  });

  it.each(['en', 'ko'] as const)('leaves no Japanese and no open place in %s', (locale) => {
    const say = serverText(translatorFor(locale), locale);
    for (const c of checks) {
      const text = say.check(c);
      expect(text, c.code).not.toMatch(/[\u3040-\u30ff\u3400-\u9fff「」（）。、]/);
      expect(text, c.code).not.toMatch(/[{}]/);
    }
  });

  it('names the place, the file and the numbers', () => {
    const say = serverText(translatorFor('en'), 'en');
    const texts = checks.map(say.check);
    expect(texts).toEqual(
      expect.arrayContaining([
        'Logo: the asset cannot be found (it may have been deleted). Choose it again.',
        'Site icon: version 9 of the asset “own-image” no longer exists.',
        'Page “Start”, Substitute image for the 3D scene: the asset “own-model” is of the wrong type for this place.',
        '2 pages have the same description. Set a description for each page.',
        '“Contact us” on page “Start” still leads to a sample (info@example.com). Replace it with your real URL, email address or phone number.',
        '“Top” on page “Start” links to that same page. Pressing it only opens the page again. Choose where it should lead instead.',
        'The Korean version has 1 untranslated item. Translate what is missing or stop publishing the Korean version.',
        'The Korean translation of “Ring Light R1” is missing “R1” from the original.',
      ]),
    );
  });

  it('keeps the sentence of the server in Japanese, and for what has no text', () => {
    const missing = checks.find((c) => c.code === 'asset_missing')!;
    expect(serverText(translatorFor('ja'), 'ja').check(missing)).toBe(missing.message);
    const en = serverText(translatorFor('en'), 'en');
    expect(en.check({ ...missing, code: 'new_check' })).toBe(missing.message);
    expect(en.check({ ...missing, data: undefined })).toBe(missing.message);
    expect(en.pubError({ code: 'new', message: '新しい' })).toBe('新しい');
  });
});
