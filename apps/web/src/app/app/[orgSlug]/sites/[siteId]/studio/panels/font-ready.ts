import type { FontFamily } from '@mirai/site-schema';
import {
  fontSheet,
  isWebFont,
  partName,
  partsOf,
  sampleName,
  SAMPLES,
  WEB_FONTS,
  type PageLang,
} from '@/site-renderer/fonts';

/**
 * Gets typefaces before they are shown. Otherwise the page on the canvas would fall back to a typeface of
 * the device for a moment, each time somebody tries another one.
 */

const sheets = new Map<string, Promise<void>>();

/** Stays in the document: what has been tried once is there at once the next time. */
function loadSheet(href: string): Promise<void> {
  let sheet = sheets.get(href);
  if (!sheet) {
    sheet = new Promise<void>((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = () => resolve();
      link.onerror = () => {
        link.remove();
        sheets.delete(href);
        reject(new Error(href));
      };
      document.head.append(link);
    });
    sheets.set(href, sheet);
  }
  return sheet;
}

const HEADINGS = 'h1, h2, h3, .site-brand';

/** The text in sight on the canvas by weight: that of the headings, or all the other. */
function textInSight(headings: boolean): Map<string, string> {
  const texts = new Map<string, string>();
  const root = document.querySelector('.vx-page .site-root');
  if (!root) return texts;
  const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const el = node.parentElement!;
    if (!!el.closest(HEADINGS) !== headings) continue;
    const { top, bottom } = el.getBoundingClientRect();
    if (bottom < 0 || top > window.innerHeight) continue;
    const { fontWeight } = getComputedStyle(el);
    texts.set(fontWeight, (texts.get(fontWeight) ?? '') + node.nodeValue);
  }
  return texts;
}

/** Ends when the letters in sight are there. Never fails: the device has a typeface as well. */
export async function fontReady(font: FontFamily, page: PageLang, headings: boolean) {
  if (!isWebFont(font)) return;
  const names = partsOf(font, page).map((_, i) => `'${partName(font, page, i)}'`);
  try {
    await loadSheet(fontSheet(font, page));
    await Promise.all(
      [...textInSight(headings)].map(([weight, text]) =>
        document.fonts.load(`${weight} 16px ${names.join()}`, text),
      ),
    );
  } catch {
    // Offline, or the server is starting again
  }
}

/** The samples of the whole list, about 25 KB. */
export function samplesReady(lang: PageLang['lang'], weight: number) {
  const names = WEB_FONTS.map((f) => `'${sampleName(f)}'`);
  void document.fonts.load(`${weight} 16px ${names.join()}`, SAMPLES[lang]).catch(() => {});
}
