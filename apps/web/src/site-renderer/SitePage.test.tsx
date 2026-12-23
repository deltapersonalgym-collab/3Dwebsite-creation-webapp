import { createStarterDocument } from '@mirai/site-schema';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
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
  const heading = (text: string, lang: 'ja' | 'en', style: object = {}) => {
    const doc = createStarterDocument({ name: 'Studio Hana', lang });
    const [hero] = doc.pages[0]!.sections;
    Object.assign(hero!.props, { heading: text });
    hero!.style = style;
    return /<h1[^>]*>/.exec(html({ doc, page: doc.pages[0]!, lang }))![0];
  };

  it('breaks between phrases only, where all of them fit on a line', () => {
    expect(heading('音を、部屋の真ん中に。', 'ja')).toMatch(/--fit:8\.\d+.*data-whole/);
    // The second phrase needs more than a line
    expect(heading('短い、とても長くて一行には入りきらない見出し', 'ja')).not.toContain(
      'data-whole',
    );
    // Somebody has chosen the size, so nothing is fitted
    expect(heading('音を、部屋の真ん中に。', 'ja', { headingScale: 1.4 })).not.toMatch(
      /--fit|whole/,
    );
    // Words stay whole there anyway
    expect(heading('Short words', 'en')).not.toContain('data-whole');
  });
});
