import {
  applyOps,
  createPage,
  createSection,
  createStarterDocument,
  newId,
  sourceHash,
  type EditOp,
  type Section,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { messagesFor } from '@/i18n/messages';
import { createTranslator } from '@/i18n/t';
import { refusal } from './refusal';

const say = (error: unknown, lang: SiteLang = 'ja') =>
  refusal(error, createTranslator(messagesFor(lang, { ai: true }), lang));

/** A site with a start page and one more, and an English version. */
function site() {
  const start = createStarterDocument({ name: 'Test' });
  const page = createPage({ title: '会社概要', slug: 'about', kind: 'about', lang: 'ja' });
  const form = createSection('contact_form');
  const doc = applyOps(start, [
    { op: 'add_page', page },
    { op: 'add_section', pageId: page.id, section: form },
    { op: 'update_meta', changes: { languages: [{ lang: 'en', publish: false }] } },
  ]).document;
  return { doc, home: doc.pages[0]!, page: doc.pages[1]!, form: form as FormSection };
}
type FormSection = Extract<Section, { type: 'contact_form' }>;
/** What people read when a change is not possible. */
function why(doc: SiteDocument, ops: EditOp[], lang?: SiteLang) {
  try {
    applyOps(doc, ops);
  } catch (e) {
    return say(e, lang);
  }
  throw new Error('The change is possible');
}

describe('why a change is not possible', () => {
  const { doc, home, page, form } = site();
  const rename = (changes: object): EditOp[] => [
    { op: 'update_page', pageId: page.id, changes: changes as Record<string, unknown> },
  ];
  const props = (changes: object): EditOp[] => [
    { op: 'update_section', pageId: page.id, sectionId: form.id, changes: { props: changes } },
  ];

  it('says how long a text is, and how long it can be', () => {
    const long = rename({ title: 'あ'.repeat(214) });
    expect(why(doc, long)).toBe(
      'この変更はできません。200文字までにしてください（今は214文字です）。',
    );
    expect(why(doc, long, 'en')).toBe(
      'This change is not possible. The limit is 200 characters. This has 214.',
    );
    expect(why(doc, long, 'ko')).toBe(
      '이 변경은 할 수 없습니다. 200자까지 쓸 수 있습니다(지금은 214자).',
    );
  });

  it('knows it for a translation, and for something new', () => {
    const translation: EditOp = {
      op: 'set_translations',
      lang: 'en',
      entries: {
        [`page:${page.id}.title`]: { v: 'a'.repeat(201), s: 'approved', h: sourceHash('会社概要') },
      },
    };
    expect(why(doc, [translation], 'en')).toContain('200 characters. This has 201.');
    // Beyond what any translation can hold, and in a list of choices
    const [text, list] = ['heading', `fields[${form.props.fields[0]!.id}].options`].map(
      (path) =>
        (v: string | string[]): EditOp[] => [
          {
            op: 'set_translations',
            lang: 'en',
            entries: { [`section:${form.id}.props.${path}`]: { v, s: 'approved', h: '' } },
          },
        ],
    );
    expect(why(doc, text!('a'.repeat(5001)), 'en')).toContain('This has 5,001.');
    expect(why(doc, list!(['a', 'b'.repeat(201)]), 'en')).toContain('This has 201.');
    expect(why(doc, list!(Array(31).fill('a')), 'en')).toContain('up to 30 here');
    const section = { ...form, id: newId('section') };
    section.props = { ...form.props, submitLabel: 'x'.repeat(300) };
    expect(why(doc, [{ op: 'add_section', pageId: page.id, section }])).toContain('300文字');
  });

  it('says how many there can be', () => {
    const fields = Array.from({ length: 21 }, (_, i) => ({
      ...form.props.fields[0]!,
      id: newId('item'),
      name: `field_${i}`,
    }));
    expect(why(doc, props({ fields }))).toBe(
      'この変更はできません。ここに置けるのは20件までです。',
    );
  });

  it('says what is taken, and by what', () => {
    const [a, b] = form.props.fields;
    expect(why(doc, rename({ slug: 'en' }))).toBe(
      'この変更はできません。ページのURL「/en」が、翻訳版のURLと重なります。ページのURLを変えてください。',
    );
    expect(why(doc, props({ fields: [a, { ...b!, name: a!.name }] }))).toBe(
      `この変更はできません。同じ名前の項目があります（${a!.name}）。`,
    );
    const other = createPage({ title: 'もう1つ', slug: 'about', kind: 'custom', lang: 'ja' });
    expect(why(doc, [{ op: 'add_page', page: other }])).toBe(
      'この変更はできません。URL「/about」は、別のページが使っています。',
    );
  });

  it('says what has to stay, and what is no longer there', () => {
    expect(why(doc, props({ submitLabel: '' }))).toBe(
      'この変更はできません。ここは空にできません。',
    );
    expect(why(doc, [{ op: 'remove_page', pageId: 'pg_gone00001' }])).toBe(
      'この変更はできません。対象が、すでに削除されています。',
    );
    const primary = { label: 'Go', action: { type: 'page', pageId: 'pg_gone00001' } };
    const cta = createSection('cta');
    const section = { ...cta, props: { ...cta.props, primary } } as Section;
    expect(why(doc, [{ op: 'add_section', pageId: home.id, section }])).toBe(
      'この変更はできません。リンク先のページやセクションが、すでに削除されています。',
    );
  });

  it('says when it is too much at once', () => {
    const ops = Array.from({ length: 201 }, () => rename({ title: 'x' })[0]!);
    expect(why(doc, ops)).toBe(
      'この変更はできません。一度に変わる箇所が多すぎます。何回かに分けてください。',
    );
  });

  it('is silent where only a developer could do something about it', () => {
    expect(why(doc, rename({ kind: 'nonsense' }))).toBeNull();
    expect(why(doc, rename({ id: 'pg_other00001' }))).toBeNull();
    expect(say(new Error('fetch failed'))).toBeNull();
  });
});
