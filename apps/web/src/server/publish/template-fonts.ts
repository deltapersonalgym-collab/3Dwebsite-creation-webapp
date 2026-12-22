import type { SiteLang } from '@mirai/site-schema';
import { buildTemplate, TEMPLATE_KEYS } from '@/templates';
import type { PublishedBody } from './fonts';
import { renderPageBody } from './render';

/**
 * The first screens of all templates. Where they are shown side by side, a single stylesheet has their
 * typefaces with just these letters, cut when the app is built (scripts/build-site-fonts.ts). In the pieces
 * of the studio it would be 3.7 MB for the Japanese ones.
 */
export const templateScreens = (lang: SiteLang, name: string): PublishedBody[] =>
  TEMPLATE_KEYS.map((key) => {
    const doc = buildTemplate(key, { name, lang });
    const [home] = doc.pages;
    const page = { ...home!, sections: home!.sections.slice(0, 3) };
    const assets = { url: () => null, illustrative: () => false };
    const runtime = { script: '', styles: [], vendorBase: '' };
    return { doc, lang, body: renderPageBody({ doc, page, lang, assets, runtime }) };
  });
