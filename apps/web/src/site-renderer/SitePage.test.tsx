import { readFileSync } from 'node:fs';
import { createSection, createStarterDocument } from '@mirai/site-schema';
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

describe('the space above and below a section', () => {
  it('is what somebody has set for phones, also in front of the 3D', () => {
    const phones = /^@container site \((max-width: 640px|width > 640px)\)$/;
    const rules = cssRules(readFileSync('src/site-renderer/site.css', 'utf8')).filter(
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
