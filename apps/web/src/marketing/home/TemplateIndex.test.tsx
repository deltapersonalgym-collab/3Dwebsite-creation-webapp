import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { TemplateIndex } from './TemplateIndex';

// There is no DOM here: whether somebody has come near is said by hand
let near = false;
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (first: unknown) => [first === false ? near : first, () => {}],
  useEffect: (run: () => void) => near && run(),
}));
const preinit = vi.hoisted(() => vi.fn());
vi.mock('react-dom', async (original) => ({ ...(await original<object>()), preinit }));

const draw = () =>
  renderToStaticMarkup(<TemplateIndex items={[]} open="開く" typefaces="/fonts/templates.css" />);

beforeEach(() => {
  near = false;
  const observer = { observe() {}, disconnect() {} };
  vi.stubGlobal('IntersectionObserver', function () {
    return observer;
  });
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
});

/*
 * React keeps a promise for each stylesheet that preinit() inserts, and nobody hears when it fails. Safari cancels what is
 * still loading as soon as a link is followed, and reported "[object Event]" as an error of the page.
 */
it('has the typefaces once somebody is near, by a link of its own', () => {
  expect(draw()).not.toContain('stylesheet');
  near = true;
  expect(draw()).toContain('<link rel="stylesheet" href="/fonts/templates.css"/>');
  expect(preinit).not.toHaveBeenCalled();
});
