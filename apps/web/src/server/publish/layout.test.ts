import {
  createScene,
  createSection,
  createStarterDocument,
  newId,
  SiteDocument,
  type Scene,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { renderPublishedPage } from './render';

const runtime = { script: '/s.js', styles: ['/s.css'], vendorBase: '/v/' };
const PHOTO = '11111111-1111-4111-8111-111111111111';
const MODEL = '22222222-2222-4222-8222-222222222222';
const urls: Record<string, string> = {
  [PHOTO]: '/a/photo.webp',
  [MODEL]: '/a/m.glb',
};
const assets = {
  url: (r: { assetId: string }) => urls[r.assetId] ?? null,
  illustrative: () => false,
};
const ref = (assetId: string) => ({ assetId });

function site(scene?: Partial<Scene>, preset: Scene['preset'] = 'product_turntable') {
  const doc = createStarterDocument({ name: 'Test' });
  const page = doc.pages[0]!;
  if (scene) page.scene = { ...createScene(preset, 'Test'), ...scene };
  return { doc, page };
}
const html = ({ doc, page }: ReturnType<typeof site>) =>
  renderPublishedPage({ doc: SiteDocument.parse(doc), page, assets, runtime });
const island = (out: string) =>
  JSON.parse(/data-voxigon-island-props="">(.*?)<\/script>/.exec(out)![1]!) as Record<
    string,
    unknown
  >;

describe('page layout', () => {
  it('writes the box model of a section as variables and leaves untouched sections alone', () => {
    const s = site();
    expect(html(s)).not.toContain('--pt:');
    s.page.sections[0]!.style = {
      padTop: 120,
      minHeight: 80,
      valign: 'end',
      variant: 'stack',
      mobile: { padTop: 32 },
    };
    const out = html(s);
    expect(out).toContain('--pt:120px');
    expect(out).toContain('--pt-m:32px');
    expect(out).toContain('--va:end');
    expect(out).toContain('--mh:calc(80 * var(--site-vh, 1svh))');
    expect(out).toContain('data-variant="stack"');
  });

  it('keeps text readable on a background of its own', () => {
    const s = site();
    s.page.sections[0]!.style = { background: { kind: 'color', color: '#101010' } };
    expect(html(s)).toMatch(/--site-text:#(fff|f)/i);
    s.page.sections[0]!.style = { background: { kind: 'color', color: '#fafafa' } };
    expect(html(s)).toContain(`--site-text:${s.doc.theme.colors.text}`);
  });

  it('puts a picture behind a section without announcing it', () => {
    const s = site();
    s.page.sections[0]!.style = {
      background: { kind: 'image', asset: ref(PHOTO), dim: 40 },
    };
    const out = html(s);
    expect(out).toMatch(
      /<div class="site-section__picture" aria-hidden="true"><img src="\/a\/photo\.webp"[^>]*alt=""/,
    );
    expect(out).toContain('opacity:0.4');
  });

  it('places the 3D behind the first section, or behind as many as the story has', () => {
    const one = site({ display: { desktop: 'backdrop', mobile: 'backdrop' } });
    expect(html(one)).toContain('class="site-stage"');
    const story = site({ display: { desktop: 'story', mobile: 'backdrop' } }, 'scroll_explainer');
    const more = [createSection('text'), createSection('text'), createSection('text')];
    story.page.sections.push(...more);
    story.page.scene!.steps![2]!.sectionId = more[1]!.id;
    const out = html(story);
    const layer = out.slice(out.indexOf('class="site-story"'), out.indexOf(`id="${more[2]!.id}"`));
    expect(layer).toContain(`id="${more[1]!.id}"`);
    // The section after the story stands outside of it
    expect(layer.match(/<\/section><\/div>/)).not.toBeNull();
  });

  it('hands objects, their pictures and models over to the browser', () => {
    const at = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } as const;
    const s = site({
      objects: [
        {
          id: newId('object'),
          source: { kind: 'catalog', key: 'phone' },
          image: ref(PHOTO),
          ...structuredClone(at),
        } as never,
        {
          id: newId('object'),
          source: { kind: 'model', asset: ref(MODEL) },
          ...structuredClone(at),
        } as never,
      ],
    });
    const props = island(html(s));
    expect(props.assets).toEqual({
      [PHOTO]: '/a/photo.webp',
      [MODEL]: '/a/m.glb',
    });
    // The customer's own set is not marked as an illustration
    expect(props.illustrative).toBe(false);
    expect(island(html(site({}))).illustrative).toBe(true);
  });

  it('gives every page exactly one title heading', () => {
    const s = site();
    const titles = () => html(s).match(/<h1[^>]*>[^<]*<\/h1>/g);
    const hero = s.page.sections[0]!;
    s.page.sections = [createSection('text'), hero, { ...createSection('hero') }];
    expect(titles()).toEqual([expect.stringContaining('site-hero__heading')]);
    s.page.sections = [createSection('gallery'), createSection('text')];
    s.page.sections[1]!.props = { heading: 'About us', body: 'Text' } as never;
    s.page.sections[0]!.props = { images: [] } as never;
    expect(titles()).toEqual(['<h1 class="site-heading" data-whole="true">About us</h1>']);
    s.page.sections = [];
    expect(titles()).toEqual([`<h1 class="site-visually-hidden">${s.page.title}</h1>`]);
  });

  it('puts the navigation behind a button on phones without needing the 3D runtime', () => {
    const out = html(site());
    expect(out).toContain('popoverTarget="site-menu"');
    expect(out).toMatch(/<nav[^>]*id="site-menu"|id="site-menu"[^>]*popover/);
    // The open menu covers the whole window, so the way out of it has to be inside
    const menu = /<nav[^>]*id="site-menu".*?<\/nav>/s.exec(out)![0];
    expect(menu).toMatch(
      /<button[^>]*aria-label="メニューを閉じる"[^>]*popoverTarget="site-menu"[^>]*popoverTargetAction="hide"/,
    );
  });
});
