import {
  applyOps,
  createScene,
  createSection,
  createStarterDocument,
  type Scene,
  type ScenePreset,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SitePage } from '@/site-renderer/SitePage';
import { buildTemplate, TEMPLATE_KEYS } from '@/templates';
import { hasHeight, placeChanges, placesOf, sceneAs, setFor, SETS, stepsOf } from './scene-ops';

type Display = Scene['display'];
const KINDS = ['product_turntable', 'scroll_explainer', 'spatial_exhibit'] as const;

const template = (key: (typeof TEMPLATE_KEYS)[number]) => buildTemplate(key, { name: 'Hana' });
/** The tile of a ready-made set in the panel for new parts */
const withSet = (doc: SiteDocument, key: (typeof SETS)[number]) => {
  const page = doc.pages[0]!;
  const { id, alt } = createScene('product_turntable', 'Hana');
  const scene = { ...setFor(doc, page.id, key), id, alt };
  return applyOps(doc, [{ op: 'set_scene', pageId: page.id, scene }]).document;
};
const parts = (doc: SiteDocument) => {
  const page = doc.pages[0]!;
  return { page, scene: page.scene!, sections: page.sections, pageId: page.id };
};
const display = (doc: SiteDocument) => parts(doc).scene.display;

/* What the three fields of the inspector do */
const as = (doc: SiteDocument, kind: ScenePreset) => {
  const { pageId } = parts(doc);
  return applyOps(doc, [{ op: 'set_scene', pageId, scene: sceneAs(doc, pageId, kind) }]).document;
};
const edit = (doc: SiteDocument, changes: Record<string, unknown>) =>
  applyOps(doc, [{ op: 'update_scene', pageId: parts(doc).pageId, changes }]).document;
const onComputers = (doc: SiteDocument, desktop: Display['desktop']) =>
  edit(doc, placeChanges(parts(doc).scene, parts(doc).sections, desktop));
const onPhones = (doc: SiteDocument, mobile: Display['mobile']) =>
  edit(doc, { display: { mobile } });
const places = (doc: SiteDocument) => placesOf(parts(doc).scene, parts(doc).sections);

/** What the fields say */
function said(doc: SiteDocument) {
  const { desktop, mobile } = places(doc);
  const word = <T,>({ value, options }: { value: T; options: { value: T; word: string }[] }) =>
    options.find((x) => x.value === value)!.word;
  return { desktop: word(desktop), mobile: word(mobile) };
}

const markupOf = (doc: SiteDocument) =>
  renderToStaticMarkup(
    <SitePage
      ctx={{
        doc,
        page: parts(doc).page,
        mode: 'published',
        islands: true,
        assetUrl: () => null,
        pageHref: (id) => `/${id}`,
      }}
    />,
  );

/** Where the page has the 3D on a wide screen and on a phone, in the words of the fields */
function drawn(doc: SiteDocument) {
  const wrapper = /<div class="site-(stage|story|split|scene-after)"([^>]*)>/.exec(markupOf(doc));
  const [, name, attributes = ''] = wrapper ?? [];
  const attribute = (key: string) => new RegExp(`data-${key}="([^"]*)"`).exec(attributes)?.[1];
  const box = name === 'split' ? 'split' : name === 'scene-after' ? 'below' : 'banner';
  const behind = name === 'stage' || name === 'story';
  const wide = { split: 'split', top: 'banner', after: 'below' }[attribute('wide') ?? ''];
  // Beside a text on a computer is above it on a phone
  const phone = behind ? attribute('mobile') : box === 'below' ? 'below' : 'banner';
  return {
    desktop: name === 'story' ? 'story' : behind ? (wide ?? 'backdrop') : box,
    mobile: display(doc).mobile === 'poster' ? 'poster' : phone,
  };
}

/** The templates, and a new page with one section and a ready-made set */
const PAGES: [name: string, doc: SiteDocument][] = [
  ...TEMPLATE_KEYS.map((key): [string, SiteDocument] => [key, template(key)]),
  ...SETS.map((key): [string, SiteDocument] => [
    `new page with ${key}`,
    withSet(createStarterDocument({ name: 'Hana' }), key),
  ]),
];

/** All of them as every kind of 3D: as that leaves it, and then at every place that the fields offer */
const everything = PAGES.flatMap(([page, doc]) =>
  KINDS.flatMap((kind) => {
    const start = as(doc, kind);
    return [
      { name: `${page} ${kind}`, kind, doc: start },
      ...places(start).desktop.options.flatMap((wide) => {
        const placed = onComputers(start, wide.value);
        return places(placed).mobile.options.map((phone) => ({
          name: `${page} ${kind} ${wide.word} ${phone.word}`,
          kind,
          doc: onPhones(placed, phone.value),
        }));
      }),
    ];
  }),
);

describe('the place of the 3D', () => {
  it('is on the page what the inspector says, on computers and on phones', () => {
    // Beside, above and behind, each with three places on phones. An explainer has a box with two of them, and is a
    // story with three where the page has a section for every step
    const others = 2 * (1 + 3 * 3);
    expect(everything).toHaveLength(8 * (others + 1 + 2 + 3) + 8 * (others + 1 + 2));
    for (const { name, doc } of everything) expect([name, drawn(doc)]).toEqual([name, said(doc)]);
  });

  it('is so in every document, whoever has written it', () => {
    for (const { name, kind, doc } of everything.filter((x) => x.name.endsWith(x.kind)))
      for (const desktop of ['split', 'banner', 'backdrop', 'story'] as const)
        for (const mobile of ['banner', 'backdrop', 'poster'] as const) {
          // Only an explainer has the last one
          if (desktop === 'story' && kind !== 'scroll_explainer') continue;
          const it = edit(doc, { display: { desktop, mobile } });
          expect([name, desktop, mobile, drawn(it)]).toEqual([name, desktop, mobile, said(it)]);
        }
  });

  it('changes for phones only where the field for phones is used', () => {
    for (const { name, doc } of everything)
      for (const { value } of places(doc).mobile.options)
        expect([name, value, drawn(onPhones(doc, value)).desktop]).toEqual([
          name,
          value,
          drawn(doc).desktop,
        ]);
  });

  it('takes phones along behind the text and away from it, unless they were set apart', () => {
    const start = template('launch');
    expect(display(start)).toEqual({ desktop: 'backdrop', mobile: 'backdrop' });
    const beside = onComputers(start, 'split');
    expect(display(beside)).toEqual({ desktop: 'split', mobile: 'banner' });
    expect(display(onComputers(beside, 'banner')).mobile).toBe('banner');
    expect(display(onComputers(beside, 'backdrop')).mobile).toBe('backdrop');
    const apart = onPhones(beside, 'backdrop');
    expect(display(onComputers(apart, 'banner')).mobile).toBe('backdrop');
    expect(display(onComputers(onPhones(start, 'banner'), 'split')).mobile).toBe('banner');
    for (const value of ['split', 'banner', 'backdrop'] as const)
      expect(display(onComputers(onPhones(start, 'poster'), value)).mobile).toBe('poster');
  });

  it('has a height to set only where that shows', () => {
    for (const { name, doc } of everything) {
      const { scene, sections } = parts(doc);
      const { desktop, mobile } = drawn(doc);
      expect([
        name,
        hasHeight(scene, sections, 'desktop'),
        hasHeight(scene, sections, 'mobile'),
      ]).toEqual([name, desktop === 'backdrop', mobile === 'backdrop' && desktop !== 'story']);
    }
  });
});

describe('an explainer', () => {
  it('goes through all of its steps, wherever it stands', () => {
    const all = everything.filter((x) => x.kind === 'scroll_explainer');
    for (const { name, doc } of all) {
      const steps = stepsOf(parts(doc).scene);
      const markup = markupOf(doc);
      expect([name, steps.length > 1]).toEqual([name, true]);
      if (drawn(doc).desktop === 'story') {
        // Every step has its own section in front of the 3D
        const front = markup.slice(markup.indexOf('class="site-story"'));
        for (const { sectionId } of steps)
          expect([name, front.includes(`id="${sectionId}"`)]).toEqual([name, true]);
        expect(new Set(steps.map((x) => x.sectionId)).size).toBe(steps.length);
        continue;
      }
      expect([name, markup.match(/<li data-step="\d"[^>]*>[^<]/g)?.length]).toEqual([
        name,
        steps.length,
      ]);
      for (const { caption } of steps) expect(markup).toContain(`>${caption}</li>`);
      // Back and forth
      expect(markup.match(/<button type="button" class="site-scene__button"/g)).toHaveLength(2);
    }
  });
});

describe('a scene that is arranged in a room', () => {
  it('starts with the points it had, and with none that lead nowhere', () => {
    for (const [name, doc] of PAGES) {
      const room = as(doc, 'spatial_exhibit');
      expect([name, parts(room).scene.hotspots]).toEqual([name, parts(doc).scene.hotspots]);
      expect([name, markupOf(room).includes('<span class="site-scene__hotspot">')]).toEqual([
        name,
        false,
      ]);
    }
  });
});

describe('trying things out', () => {
  it('has a way back: every other kind and every other place leads to where it started', () => {
    for (const [name, start] of PAGES) {
      const { scene } = parts(start);
      const from = (to: string) => [name, to, scene.display];
      for (const kind of KINDS)
        expect([name, kind, display(as(as(start, kind), scene.preset))]).toEqual(from(kind));
      for (const { value } of places(start).desktop.options) {
        const back = onComputers(onComputers(start, value), scene.display.desktop);
        expect([name, value, display(back)]).toEqual(from(value));
      }
    }
  });

  it('gives a story back its sections, also after some of them were removed', () => {
    const start = template('story');
    const { page, scene } = parts(start);
    const { document } = applyOps(start, [
      { op: 'remove_section', pageId: page.id, sectionId: stepsOf(scene)[1]!.sectionId! },
    ]);
    const box = onComputers(document, 'banner');
    const again = parts(onComputers(box, 'story'));
    const ids = again.sections.map((x) => x.id);
    const told = stepsOf(again.scene).map((x) => ids.indexOf(x.sectionId!));
    expect(told).toEqual([0, 1, 2, 3]);
  });

  it('keeps the sections that somebody has chosen for the other steps of a story', () => {
    const start = template('story');
    const { page, scene, sections } = parts(start);
    expect(sections.length).toBeGreaterThan(5);
    /** The story told by these sections, after one was removed and the 3D has been in a box. */
    const told = (chosen: number[], removed: number) => {
      const steps = stepsOf(scene).map((x, i) => ({ ...x, sectionId: sections[chosen[i]!]!.id }));
      const lost = sections[removed]!.id;
      const { document } = applyOps(edit(start, { steps }), [
        { op: 'remove_section', pageId: page.id, sectionId: lost },
      ]);
      const again = parts(onComputers(onComputers(document, 'banner'), 'story'));
      return stepsOf(again.scene).map((x) => sections.findIndex((y) => y.id === x.sectionId));
    };
    expect(told([0, 2, 4, 5], 2)).toEqual([0, 1, 4, 5]);
    expect(told([1, 2, 3, 4], 1)).toEqual([0, 2, 3, 4]);
    // There is none between its neighbours: the steps have to move up, for a story goes down the page
    expect(told([0, 1, 2, 4], 1)).toEqual([0, 2, 3, 4]);
  });
});

describe('what a ready-made set writes onto the page', () => {
  const page = (...sections: Section[]) => {
    const doc = createStarterDocument({ name: 'Hana' });
    doc.pages[0]!.sections = sections;
    return doc;
  };
  const text = (heading?: string): Section => ({
    id: createSection('text').id,
    type: 'text',
    props: { heading, body: '本文です' },
  });
  const headings = ['店のこと', '豆の\n選び方', undefined, '焼き方', '道順'];

  it('names the points of a room by the headings that visitors read', () => {
    const doc = page(...headings.map(text));
    const { scene, sections } = parts(withSet(doc, 'room'));
    // Neither the first section, which one sees already, nor one without a name
    expect(scene.hotspots!.map((x) => [x.label, x.target])).toEqual([
      ['豆の選び方', { type: 'section', sectionId: sections[1]!.id }],
      ['焼き方', { type: 'section', sectionId: sections[3]!.id }],
      ['道順', { type: 'section', sectionId: sections[4]!.id }],
    ]);
  });

  it('describes the steps of the exploded view in the same way', () => {
    const { scene } = parts(withSet(page(...headings.map(text)), 'exploded'));
    expect(stepsOf(scene).map((x) => x.caption)).toEqual([
      '豆の選び方',
      '分解したところ',
      '焼き方',
      '道順',
    ]);
  });
});

describe('the exploded view, made for a page', () => {
  it('is a story where every step can have a section', () => {
    // Four sections, and more than that: then the opening of the page stays out of it
    for (const [key, first] of [
      ['corporate', 0],
      ['launch', 1],
    ] as const) {
      const { scene, sections } = parts(withSet(template(key), 'exploded'));
      expect(scene.display).toEqual({ desktop: 'story', mobile: 'backdrop' });
      expect(stepsOf(scene).map((x) => x.sectionId)).toEqual(
        sections.slice(first, first + 4).map((x) => x.id),
      );
    }
  });

  it('has a place of its own and words for every step on a shorter page', () => {
    const { scene } = parts(
      withSet(createStarterDocument({ name: 'Hana', lang: 'en' }), 'exploded'),
    );
    expect(scene.display).toEqual({ desktop: 'banner', mobile: 'banner' });
    expect(stepsOf(scene).map((x) => [x.caption, x.sectionId])).toEqual([
      ['Overview', undefined],
      ['Taken apart', undefined],
      ['The parts inside', undefined],
      ['Put back together', undefined],
    ]);
  });
});
