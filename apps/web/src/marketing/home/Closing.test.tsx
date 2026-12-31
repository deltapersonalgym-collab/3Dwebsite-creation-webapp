import { createHash } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UI_LOCALES } from '@/i18n/locales';
import { STILL_KINDS, stillFrames, stillSource } from '@/site-renderer/scene/stills';
import { closingDocument } from '../closing-document';
import { HOME_STILLS } from '../stills';
import { Closing } from './Closing';

// The one explainer that is not a story and all the same behind its text: the page leads its steps (ClosingScene.tsx)
describe.each(UI_LOCALES)('the end of the front page (%s)', (locale) => {
  const markup = renderToStaticMarkup(<Closing locale={locale} known={false} leads={{}} />);

  it('has its 3D behind the text, and nothing to press but the buttons of the text', () => {
    const [stage, ...more] = markup.split('class="site-stage"');
    expect([stage!.includes('site-scene'), more.length]).toEqual([false, 1]);
    expect(markup).toContain('data-layout="backdrop"');
    expect(markup).not.toMatch(/site-scene-after|site-scene__controls|site-scene__steps|<ol/);
    // The caption of both steps is the heading, which stands there once
    const { heading } = closingDocument(locale).pages[0]!.sections[0]!.props as { heading: string };
    const words = markup.replaceAll(/<[^>]+>/g, '');
    expect(words.split(heading.replaceAll('\n', '')).length).toBeLessThanOrEqual(2);
  });

  it('puts its picture where the 3D appears', () => {
    const style = /class="site-scene__poster"[^>]*style="([^"]+)"/.exec(markup)![1]!;
    const values = Object.fromEntries(style.split(';').map((pair) => pair.split(':')));
    expect(values).toMatchObject({
      '--wide-x': '4.7',
      '--wide-y': '2.2',
      '--wide-rise': '0.3',
      '--phone-x': '1.25',
      '--phone-y': '3',
    });
    expect(Number(values['--phone-rise'])).toBeCloseTo(1 / 3);
  });

  it('has current pictures', () => {
    const doc = closingDocument(locale);
    const { sections, scene } = doc.pages[0]!;
    // It is drawn closed (scripts/stills/page.ts)
    const at = { scene: { ...scene!, steps: scene!.steps!.slice(-1) }, sections, led: true };
    for (const kind of STILL_KINDS) {
      const source = stillSource(at, doc.theme.colors, {}, kind);
      const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
      const { width, height } = stillFrames(at)[kind];
      expect(HOME_STILLS[`closing-${kind}`], 'run `pnpm stills:build home`').toEqual([
        hash,
        width,
        height,
      ]);
    }
  });
});
