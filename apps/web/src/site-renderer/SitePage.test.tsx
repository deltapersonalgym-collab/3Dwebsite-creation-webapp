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
