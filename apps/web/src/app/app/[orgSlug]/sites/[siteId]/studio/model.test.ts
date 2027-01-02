import {
  applyOps,
  BASIC_SECTION_TYPES,
  createExtensionBlockSection,
  createSection,
  createStarterDocument,
  newId,
  Section as SectionSchema,
  type Section,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { fieldChanges, otherAreas, readPath, stillThere, textFieldsOf } from './model';

const asset = { assetId: '5f0c1f3e-0a61-4c53-9a39-1f4b8f3f7a10' };
/** One of every section, with every optional text filled in. */
const sections: Section[] = [
  ...BASIC_SECTION_TYPES.map((t) => createSection(t)),
  createExtensionBlockSection({
    extensionId: 'acme.calendar',
    blockId: 'calendar',
    name: 'Calendar',
    settings: {},
  }),
].map((s) => {
  const button = { label: 'Go', action: { type: 'url' as const, href: 'https://example.com' } };
  if (s.type === 'hero')
    Object.assign(s.props, {
      primaryCta: button,
      secondaryCta: button,
      overlays: [{ id: newId('item'), text: 'New', tone: 'badge', box: { x: 0, y: 0, w: 20 } }],
    });
  if (s.type === 'cta') s.props.secondary = button;
  if (s.type === 'gallery')
    s.props.images = [{ id: newId('item'), asset, alt: 'Lamp', caption: 'Lamp' }];
  return textFieldsOf(s)
    .filter((f) => !readPath(s, f.path))
    .reduce((next, f) => write(next, f.path, 'text'), s);
});

function write(section: Section, path: string, value: string | undefined): Section {
  const doc = createStarterDocument({ name: 'Test' });
  const page = doc.pages[0]!;
  page.sections = [section];
  const { changes, unset } = fieldChanges(section, path, value);
  const next = applyOps(doc, [
    { op: 'update_section', pageId: page.id, sectionId: section.id, changes, unset },
  ]).document;
  return next.pages[0]!.sections[0]!;
}

describe.each(sections.map((s) => [s.type, s] as const))('texts of %s', (_, section) => {
  const fields = textFieldsOf(section);

  it('writes each text and nothing else', () => {
    for (const f of fields) {
      const next = write(section, f.path, 'changed');
      expect(readPath(next, f.path), f.path).toBe('changed');
      expect(write(next, f.path, readPath(section, f.path) as string), f.path).toEqual(section);
    }
  });

  it('stays valid when a text that is not required is emptied', () => {
    for (const f of fields.filter((x) => !x.required)) {
      const next = write(section, f.path, '');
      expect(SectionSchema.safeParse(next).error?.issues ?? [], f.path).toEqual([]);
      expect(readPath(next, f.path) || '', f.path).toBe('');
    }
  });

  it('knows how long each text can be', () => {
    for (const f of fields) {
      expect(() => write(section, f.path, 'x'.repeat(f.max)), f.path).not.toThrow();
      expect(() => write(section, f.path, 'x'.repeat(f.max + 1)), f.path).toThrow();
    }
  });

  it('knows which texts are required', () => {
    for (const f of fields) {
      const { id, ...rest } = structuredClone(section);
      const next = { id, ...rest } as Section;
      const { changes } = fieldChanges(next, f.path, 'x');
      // The empty text put in by force, past the function that would take it away
      const forced = JSON.parse(JSON.stringify(changes).replaceAll('"x"', '""')) as {
        props: object;
      };
      const doc = createStarterDocument({ name: 'Test' });
      doc.pages[0]!.sections = [next];
      const op = {
        op: 'update_section' as const,
        pageId: doc.pages[0]!.id,
        sectionId: id,
        changes: forced,
      };
      const check = () => SectionSchema.parse(applyOps(doc, [op]).document.pages[0]!.sections[0]);
      if (f.required) expect(check, f.path).toThrow();
      else expect(check, f.path).not.toThrow();
    }
  });
});

describe('selection', () => {
  it('ends when a button, a picture or an entry is gone', () => {
    const doc = createStarterDocument({ name: 'Test' });
    const page = doc.pages[0]!;
    const hero = sections.find((s) => s.type === 'hero')!;
    const features = sections.find((s) => s.type === 'features')!;
    page.sections = [hero, features];
    const at = (s: Section, path: string) =>
      stillThere({ kind: 'element', sectionId: s.id, path }, page);
    expect(at(hero, 'props.primaryCta')).toBe(true);
    expect(at(hero, 'props.media')).toBe(false);
    // Not written yet, but there is a place for it
    expect(at(hero, 'props.eyebrow')).toBe(true);
    const items = (features.props as { items: { id: string }[] }).items;
    expect(at(features, `props.items[${items[0]!.id}].title`)).toBe(true);
    expect(at(features, 'props.items[itm_missing01].title')).toBe(false);
    expect(stillThere({ kind: 'section', sectionId: 'sec_missing01' }, page)).toBe(false);
  });
});

describe('the areas for a request that ended in a question', () => {
  const site = { id: 'site', scope: null };
  const page = { id: 'page', scope: ['page:p1'] };
  const section = { id: 'selection', scope: ['section:s1'] };
  const areas = [site, page, section];
  const ids = (run: Parameters<typeof otherAreas>[0]) => otherAreas(run, areas).map((a) => a.id);

  it('offers every other area for a request of the AI panel', () => {
    expect(ids({ mode: 'apply', scope: ['page:p1'], allowedPaths: null })).toEqual([
      'site',
      'selection',
    ]);
    expect(ids({ mode: 'apply', scope: null, allowedPaths: null })).toEqual(['page', 'selection']);
  });

  it('does not offer the whole site for a proposal, which the server refuses without an area', () => {
    expect(ids({ mode: 'propose', scope: ['page:p1'], allowedPaths: null })).toEqual(['selection']);
  });

  it('keeps a request about a part with its part', () => {
    expect(ids({ mode: 'propose', scope: ['section:s1'], allowedPaths: ['props'] })).toEqual([]);
  });
});
