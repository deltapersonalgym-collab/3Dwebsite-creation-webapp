import { readFileSync } from 'node:fs';
import { createScene, createSection, createStarterDocument } from '@mirai/site-schema';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildTemplate, TEMPLATE_KEYS } from '@/templates';
import { cssRules } from '../../test/css';
import { SitePage } from './SitePage';
import type { RenderContext } from './types';

const doc = createStarterDocument({ name: 'Studio Hana', lang: 'en' });
const html = (more: Partial<RenderContext> = {}) =>
  renderToStaticMarkup(
    <SitePage
      ctx={{
        doc,
        page: doc.pages[0]!,
        mode: 'published',
        assetUrl: () => null,
        pageHref: (id) => `/${id}`,
        ...more,
      }}
    />,
  );

describe('a page inside another page', () => {
  it('has its header and footer when it stands alone', () => {
    expect(html()).toContain('class="site-top');
    expect(html()).toContain('<footer');
    expect(html()).toContain('id="site-main"');
  });

  it('leaves both, and the landmark, to the page around it', () => {
    const bare = html({ bare: true });
    expect(bare).not.toContain('class="site-top');
    expect(bare).not.toContain('<footer');
    expect(bare).not.toContain('id="site-main"');
    expect(bare).toContain('<h1');
  });
});

describe('the large heading of a page', () => {
  const title = (text: string, lang: 'ja' | 'en', style: object = {}) => {
    const doc = createStarterDocument({ name: 'Studio Hana', lang });
    const [hero] = doc.pages[0]!.sections;
    Object.assign(hero!.props, { heading: text });
    hero!.style = style;
    return /(<h1[^>]*>)(.*?)<\/h1>/s.exec(html({ doc, page: doc.pages[0]!, lang }))!;
  };
  const heading = (...of: Parameters<typeof title>) => title(...of)[1]!;
  const inside = (...of: Parameters<typeof title>) => title(...of)[2]!;

  it('breaks between phrases only, where all of them fit on a line', () => {
    expect(heading('音を、部屋の真ん中に。', 'ja')).toMatch(/--fit:8\.\d+.*data-whole/);
    expect(inside('音を、部屋の真ん中に。', 'ja')).toBe('音を、<wbr/>部屋の真ん中に。');
    // The second phrase needs more than a line
    expect(heading('短い、とても長くて一行には入りきらない見出し', 'ja')).not.toContain(
      'data-whole',
    );
    expect(inside('短い、とても長くて一行には入りきらない見出し', 'ja')).not.toContain('<wbr');
    // Somebody has chosen the size, so nothing is fitted
    expect(heading('音を、部屋の真ん中に。', 'ja', { headingScale: 1.4 })).not.toMatch(
      /--fit|whole/,
    );
    // Words stay whole there anyway
    expect(heading('Short words', 'en')).not.toContain('data-whole');
  });

  it('is followed by smaller ones that keep their phrases too, at the size they have', () => {
    const second = (text: string, lang: 'ja' | 'en') => {
      const doc = createStarterDocument({ name: 'Studio Hana', lang });
      const section = createSection('text');
      Object.assign(section.props, { heading: text });
      doc.pages[0]!.sections = [doc.pages[0]!.sections[0]!, section];
      return /<h2[^>]*>/.exec(html({ doc, page: doc.pages[0]!, lang }))![0];
    };
    expect(second('図面がなくても、相談できます', 'ja')).toBe(
      '<h2 class="site-heading" data-whole="true">',
    );
    expect(second('とても長くて一行には入りきらない見出し', 'ja')).toBe(
      '<h2 class="site-heading">',
    );
    expect(second('Short words', 'en')).toBe('<h2 class="site-heading">');
  });
});

describe('a page in a window taller than wide', () => {
  const picture = (kind: string) => ({ url: `/${kind}.webp`, width: 1200, height: 800 });
  const page = (key: (typeof TEMPLATE_KEYS)[number], more: Partial<RenderContext> = {}) => {
    const doc = buildTemplate(key, { name: 'Studio Hana', lang: 'en' });
    const stills = () => ({ wide: picture('wide'), phone: picture('phone') });
    return html({ doc, page: doc.pages[0]!, stills, ...more });
  };
  const upright = (markup: string) => /data-upright="(\w*)"/.exec(markup)?.[1];

  it('has the arrangement of phones for its 3D, and their picture', () => {
    for (const key of TEMPLATE_KEYS) {
      const markup = page(key);
      expect([key, upright(markup)]).toEqual([key, key === 'story' ? '' : 'above']);
      expect(markup).toContain('media="(max-width: 640px), (orientation: portrait)"');
    }
  });

  it('stays as it is where it is only a part of the window', () => {
    for (const more of [
      { framed: true },
      { editing: true },
      { thumbnail: true },
      { bare: true },
    ] satisfies Partial<RenderContext>[]) {
      expect(upright(page('event', more))).toBeUndefined();
      expect(page('event', more)).not.toContain('orientation: portrait');
    }
    // The first view of the front page is such a part, and yet as large as the window
    expect(upright(page('event', { bare: true, whole: true }))).toBe('above');
  });

  it('needs 3D that stays behind the text on phones', () => {
    const doc = buildTemplate('event', { name: 'Studio Hana', lang: 'en' });
    doc.pages[0]!.scene!.display.mobile = 'banner';
    expect(upright(html({ doc, page: doc.pages[0]! }))).toBeUndefined();
  });
});

const styles = cssRules(readFileSync('src/site-renderer/site.css', 'utf8'));

describe('a page with its 3D behind the text on one kind of screen', () => {
  const page = (desktop: 'split' | 'banner' | 'backdrop', mobile: 'banner' | 'backdrop') => {
    const doc = buildTemplate('corporate', { name: 'Studio Hana', lang: 'en' });
    const { scene } = doc.pages[0]!;
    scene!.display = { desktop, mobile };
    // Dark, on a light page
    scene!.background = { color: '#101014', transparent: false };
    const markup = html({ doc, page: doc.pages[0]! });
    const tag = (name: string) => new RegExp(`<div class="${name}"[^>]*>`).exec(markup)![0];
    return { root: tag('site-root'), top: tag('site-top'), stage: tag('site-stage') };
  };
  const DARK = /--site-text:#fff.*--site-bg:#101014/;
  const HELD = /--over-text:#fff.*--over-bg:#101014/;

  it('has the colors for text over the 3D there, and those of the page on the other', () => {
    const both = page('backdrop', 'backdrop');
    expect(both.root).toContain('data-header="over"');
    expect(both.top).toMatch(DARK);
    expect(both.stage).toMatch(DARK);
    expect(both.stage).not.toContain('data-over');

    const phone = page('split', 'backdrop');
    expect(phone.root).not.toContain('data-header');
    for (const tag of [phone.top, phone.stage]) {
      expect(tag).toMatch(/data-over="phone"/);
      expect(tag).toMatch(HELD);
      expect(tag).not.toMatch(DARK);
    }

    // The header lies over the 3D on phones too: it is the first thing on the page
    const wide = page('backdrop', 'banner');
    expect(wide.root).toContain('data-header="over"');
    expect(wide.top).toMatch(DARK);
    expect(wide.stage).toMatch(/data-over="wide"/);
    expect(wide.stage).toMatch(HELD);
    expect(wide.stage).not.toMatch(DARK);
  });

  it('has the words of an explainer in colors for the background they stand on', () => {
    const doc = buildTemplate('corporate', { name: 'Studio Hana', lang: 'en' });
    const page = doc.pages[0]!;
    const box = (background: { color: string; transparent: boolean }) => {
      page.scene = { ...createScene('scroll_explainer', 'Scene', 'en'), background };
      return /<div class="site-scene-after"[^>]*>/.exec(html({ doc, page }))![0];
    };
    expect(box({ color: '#101014', transparent: false })).toMatch(DARK);
    // The color of the page is good enough here
    expect(box({ color: '#f1f1ee', transparent: false })).not.toContain('--site-text');
    // Nothing is behind them but the page
    expect(box({ color: '#101014', transparent: true })).not.toContain('--site-text');
  });

  const WIDE = '@container site (width > 640px)';
  const PHONE = '@container site (max-width: 640px)';
  /** What the rules with exactly this selector set */
  const sets = (selector: string, around: string[] = []) =>
    Object.fromEntries(
      styles
        .filter((r) => r.around.join() === around.join())
        .filter((r) => r.selector.split(/,\s*(?![^(]*\))/).includes(selector))
        .flatMap((r) => r.body.split(';').filter((x) => x.trim()))
        .map((x) => [x.slice(0, x.indexOf(':')).trim(), x.slice(x.indexOf(':') + 1).trim()]),
    );

  it('has a rule that hands on these colors', () => {
    const colors = Object.fromEntries(
      ['text', 'muted', 'bg'].map((x) => [`--site-${x}`, `var(--over-${x})`]),
    );
    expect(sets("[data-over='phone']", [PHONE])).toEqual(colors);
    expect(sets("[data-over='wide']", [WIDE])).toEqual(colors);
    // On a phone the 3D has its own background all the same
    expect(
      sets("[data-over='wide'] > :is(.site-stage__layer, .site-story__layer)", [PHONE]),
    ).toEqual(colors);
    // And so it has beside the text on a wide screen, where its button lies on it
    expect(sets('.site-stage[data-wide] > .site-stage__layer', [WIDE])).toEqual(colors);
  });

  it('looks on wide screens like one that has its 3D in that place everywhere', () => {
    const [split, after] = ['split', 'after'].map((x) => `.site-stage[data-wide='${x}']`);
    const exhibition = ".site-root[data-scene-layout='spatial_exhibit']";
    const pairs = [
      [split!, '.site-split'],
      [
        `${split} > .site-section > .site-container`,
        '.site-split > .site-section > .site-container',
      ],
      [`${split} .site-hero`, '.site-split .site-hero'],
      [`${split} .site-scene__viewport`, '.site-split .site-scene__viewport'],
      [`${after} .site-hero`, `${exhibition} .site-section:first-child .site-hero`],
      [`${after} .site-hero > * > *`, `${exhibition} .site-section:first-child .site-hero > * > *`],
      [`${after} .site-actions`, `${exhibition} .site-section:first-child .site-actions`],
      [`${after} .site-scene__viewport`, `${exhibition} .site-scene-after .site-scene__viewport`],
    ];
    for (const [one, all] of pairs) {
      expect([all, Object.keys(sets(all!)).length > 0]).toEqual([all, true]);
      expect([one, sets(one!, [WIDE])]).toEqual([one, sets(all!)]);
    }
    // On phones the 3D gives this section its own space
    expect(sets(`${after} > .site-section`)).toEqual(
      sets(`${exhibition} .site-section:first-child`),
    );
    const { height, ...box } = sets('.site-stage[data-wide] .site-scene__viewport', [WIDE]);
    expect(height).toBe('auto');
    expect(sets('.site-scene__viewport')).toMatchObject(box);
  });
});

describe('a point in the 3D', () => {
  it('looks like something to press only where it leads somewhere', () => {
    const look = (selector: string) => styles.find((r) => r.selector === selector)?.body;
    expect(look('.site-scene__hotspot')).toMatch(/border: 1px.*border-radius: 999px/s);
    expect(look('.site-scene__hotspot:not(a)')).toMatch(/min-height: 0.*border: 0/s);
  });
});

describe('the space above and below a section', () => {
  it('is what somebody has set for phones, also in front of the 3D', () => {
    const phones = /^@container site \((max-width: 640px|width > 640px)\)$/;
    const rules = styles.filter(
      ({ around, selector }) =>
        around.some((rule) => phones.test(rule)) &&
        /\.site-section(:first-child)?(,|$)/.test(selector),
    );
    const paddings = rules.flatMap(({ selector, body }) =>
      [...body.matchAll(/padding(-top|-bottom|-block)?:([^;]+)/g)].map(([, side, value]) => ({
        selector,
        value: value!.trim(),
        names: side === '-top' ? ['pt'] : side === '-bottom' ? ['pb'] : ['pt', 'pb'],
      })),
    );
    expect(paddings.length).toBeGreaterThan(6);
    expect(
      paddings.filter(({ names, value }) => !names.every((n) => value.includes(`var(--${n}-m,`))),
    ).toEqual([]);
  });
});
