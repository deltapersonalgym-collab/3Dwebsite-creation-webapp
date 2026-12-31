import { describe, expect, it, vi } from 'vitest';
import {
  applyOps,
  createStarterDocument,
  SITE_LANGS,
  sourceHash,
  translatableFields,
  translationSummary,
  type Cta,
  type Section,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { messagesFor } from '@/i18n/messages';
import { createTranslator } from '@/i18n/t';
import { linkChecks } from '@/server/publish/checks';
import { buildTemplate, TEMPLATE_KEYS } from '@/templates';
import { actionsFor } from './actions';
import type { Notice } from './context';
import { entryOf } from './doc-ops';
import { textFieldsOf } from './model';
import { EditorStore, type EditorApi } from './store';

// Actions scroll to what they made
vi.stubGlobal('requestAnimationFrame', () => 0);

/** What people do first with a template has to work, in every template and every language. */
const SITES = TEMPLATE_KEYS.flatMap((key) =>
  SITE_LANGS.map((lang) => ({
    site: `${key} ${lang}`,
    doc: buildTemplate(key, { name: 'Test', lang }),
  })),
);

/** The studio on one page of a site. Nothing reaches a server: what counts is the document. */
function studio(doc: SiteDocument, pageId = doc.pages[0]!.id, lang: SiteLang = 'ja') {
  const never = () => new Promise<never>(() => {});
  const api: EditorApi = {
    edit: never,
    undo: never,
    restore: never,
    draft: never,
    revisions: never,
    document: never,
  };
  const store = new EditorStore(api, {
    site: { id: 's', name: 's' },
    revision: { id: 'r', number: 1 },
    document: doc,
    migratedFrom: null,
  });
  const refused: unknown[] = [];
  store.hear((e) => {
    if (e.type === 'invalid') refused.push(e.error);
  });
  const said: Omit<Notice, 'id'>[] = [];
  const act = actionsFor(
    {
      store,
      pageId,
      openPage: () => {},
      selection: null,
      select: () => {},
      insertAt: null,
      setInsertAt: () => {},
      lang: 'ja',
      translating: false,
      commit: (ops, summary) => store.commit(ops, summary),
      commitSource: (ops, summary) => store.commit(ops, summary),
      say: (n) => void said.push(n),
      canvas: { current: null },
      engine: { current: null },
      device: 'desktop',
      step: 0,
    },
    createTranslator(messagesFor(lang, { ai: true }), lang),
    { section: (s) => s.type },
  );
  return { store, act, said, refused, now: () => store.get().doc };
}

describe.each(SITES)('$site', ({ doc }) => {
  it('lets go of every section, and one undo brings it back with all links', () => {
    const kept: string[] = [];
    for (const page of doc.pages)
      for (const section of page.sections) {
        const s = studio(doc, page.id);
        s.act.removeSection(section.id);
        const left = s.now().pages.find((p) => p.id === page.id)!.sections;
        if (left.some((x) => x.id === section.id)) kept.push(`${section.type}: ${s.refused[0]}`);
        void s.store.undo();
        expect(s.now()).toEqual(doc);
      }
    expect(kept).toEqual([]);
  });

  it('lets go of every page but the start page', () => {
    const kept: string[] = [];
    for (const page of doc.pages.filter((p) => p.slug !== '')) {
      const s = studio(doc, page.id);
      s.act.removePage(page.id);
      if (s.now().pages.some((p) => p.id === page.id)) kept.push(`${page.title}: ${s.refused[0]}`);
      void s.store.undo();
      expect(s.now()).toEqual(doc);
    }
    expect(kept).toEqual([]);
  });
});

describe.each(SITES)('a new call to action in $site', ({ doc }) => {
  it('has a button that leads to the enquiries of the site', () => {
    const contact = doc.pages.find((p) => p.kind === 'contact')!;
    const form = contact.sections.find((x) => x.type === 'contact_form')!;
    for (const page of doc.pages) {
      const s = studio(doc, page.id);
      s.act.addSection(s.act.newSection('cta'), 0);
      const added = s.now().pages.find((p) => p.id === page.id)!.sections[0]!;
      expect((added.props as { primary: Cta }).primary.action).toEqual(
        page === contact
          ? { type: 'section', sectionId: form.id }
          : { type: 'page', pageId: contact.id },
      );
    }
  });
});

/** Everything in a section that can be selected: its texts and buttons, and the entries of its lists. */
const elementsOf = (section: Section) => [
  ...['primaryCta', 'secondaryCta', 'primary', 'secondary'].map((k) => `props.${k}`),
  ...textFieldsOf(section).map((f) => f.path),
];
const count = (doc: SiteDocument) => (JSON.stringify(doc).match(/"id":/g) ?? []).length;

describe.each(SITES)('a copy in $site', ({ doc }) => {
  it('can be made of every page, section, entry and object', () => {
    const failed: string[] = [];
    for (const page of doc.pages) {
      const copy = (name: string, run: (act: ReturnType<typeof studio>['act']) => void) => {
        const s = studio(doc, page.id);
        run(s.act);
        if (count(s.now()) <= count(doc)) failed.push(`${name}: ${s.refused[0]}`);
      };
      copy(page.title, (act) => act.duplicatePage(page.id));
      for (const o of page.scene?.objects ?? [])
        copy(`object ${o.id}`, (act) => act.duplicateObject(o.id));
      for (const section of page.sections) {
        copy(section.type, (act) => act.duplicateSection(section.id));
        for (const path of elementsOf(section).filter((p) => entryOf(section, p)))
          copy(`${section.type} ${path}`, (act) => act.duplicateEntry(section.id, path));
      }
    }
    expect(failed).toEqual([]);
  });
});

describe.each(SITES.filter((s) => s.site.endsWith(' ja')))('a translated $site', ({ doc }) => {
  const { document } = applyOps(doc, [
    { op: 'update_meta', changes: { languages: [{ lang: 'en', publish: true }] } },
    {
      op: 'set_translations',
      lang: 'en',
      entries: Object.fromEntries(
        translatableFields(doc).map((f) => [
          f.key,
          { v: f.value, s: 'approved', h: sourceHash(f.value) },
        ]),
      ),
    },
  ]);

  it('is copied as well after something translated was deleted in it', () => {
    const failed: string[] = [];
    let deleted = 0;
    for (const page of document.pages)
      for (const section of page.sections)
        for (const path of elementsOf(section)) {
          const s = studio(document, page.id);
          s.act.removeElement(section.id, path, path);
          const without = s.now();
          if (without === document) continue;
          deleted++;
          s.act.duplicateSection(section.id);
          const copied = s.now();
          s.act.duplicatePage(page.id);
          if (copied === without || s.now() === copied)
            failed.push(`${section.type} without ${path}: ${s.refused[0]}`);
          // What is left has its translation in the copy, and nothing is left over from the rest
          expect(translationSummary(s.now(), 'en').missing).toBe(1); // the title of the copied page
        }
    expect(deleted).toBeGreaterThan(5);
    expect(failed).toEqual([]);
  });
});

describe('a button that can only lead to its own page', () => {
  const buttons = (doc: SiteDocument) => {
    const home = doc.pages[0]!;
    return home.sections.flatMap((s) => {
      const p = s.props as Record<string, unknown>;
      return ([p.primaryCta, p.secondaryCta, p.primary, p.secondary] as (Cta | undefined)[]).filter(
        (b) => b?.action.type === 'page' && b.action.pageId === home.id,
      );
    });
  };

  it.each(SITE_LANGS)('is named on a site with one page (%s), once it is made', (lang) => {
    const s = studio(createStarterDocument({ name: 'Test', lang }), undefined, lang);
    expect(linkChecks(s.now())).toEqual([]);
    s.act.addSection(s.act.newSection('cta'));
    expect(buttons(s.now())).toHaveLength(1);
    expect(linkChecks(s.now())).toMatchObject([{ level: 'warning', code: 'link_self' }]);
  });

  it.each(SITES)('is named after deleting the contact page of $site', ({ doc }) => {
    const s = studio(doc);
    s.act.removePage(doc.pages.find((p) => p.kind === 'contact')!.id);
    const left = buttons(s.now());
    expect(left).not.toEqual([]);
    const { title } = s.now().pages[0]!;
    expect(linkChecks(s.now()).map((c) => [c.code, c.data])).toEqual(
      left.map((b) => ['link_self', { page: title, label: b!.label }]),
    );
  });
});

describe('the message after deleting something', () => {
  const lines = (key: 'corporate' | 'showroom', lang: SiteLang, what: 'page' | 'section') => {
    const doc = buildTemplate(key, { name: 'Test', lang });
    const [home] = doc.pages;
    const s = studio(doc, home!.id, lang);
    const spot = home!.scene?.hotspots?.[0]?.target;
    if (what === 'page') s.act.removePage(doc.pages.find((p) => p.kind === 'contact')!.id);
    else s.act.removeSection((spot as { sectionId: string }).sectionId);
    return s.said.map((n) => [n.text, ...n.changes!]);
  };

  it('says what went with it, and where buttons lead now', () => {
    expect(lines('corporate', 'ja', 'page')).toEqual([
      [
        'お問い合わせを削除しました',
        'ここへつながるボタン1個も外しました',
        'ボタン1個のリンク先を「ホーム」に変えました',
      ],
    ]);
    expect(lines('corporate', 'en', 'page')).toEqual([
      [
        'Contact deleted',
        'A button that led there is gone as well',
        'A button now leads to “Home”',
      ],
    ]);
    expect(lines('corporate', 'ko', 'page')).toEqual([
      [
        '삭제했습니다: 문의',
        '이곳으로 연결된 버튼 1개도 없앴습니다',
        '버튼 1개의 연결 대상을 “홈”으로 바꿨습니다',
      ],
    ]);
    expect(lines('showroom', 'en', 'section')).toEqual([
      ['text deleted', 'A hotspot no longer has a link'],
    ]);
  });

  it('offers to put everything back', () => {
    const doc = buildTemplate('corporate', { name: 'Test' });
    const s = studio(doc);
    s.act.removePage(doc.pages.find((p) => p.kind === 'contact')!.id);
    s.said[0]!.action!.run();
    expect(s.now()).toEqual(doc);
  });
});
