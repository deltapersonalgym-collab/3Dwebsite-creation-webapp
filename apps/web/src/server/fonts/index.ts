import type { SiteLang } from '@mirai/site-schema';
import { sheetAddress } from '@/site-renderer/fonts';
import { getConfig } from '../config';
import { fontLibrary, once, packedFonts, type FontSource, type TemplateSheets } from './library';

async function source(): Promise<FontSource> {
  const directory = getConfig().FONTS_DIR;
  if (process.env.NODE_ENV === 'production') return packedFonts(directory ?? 'dist/fonts');
  if (directory) return packedFonts(directory);
  const { packageFonts } = await import('./packages');
  return packageFonts();
}

/** The typefaces of the sites on this server. Fails if they were not deployed with the app. */
export const siteFonts = once(async () => fontLibrary(await source()));

/**
 * A stylesheet with exactly the letters of the built-in templates: of one as a whole, or of the first
 * screens of all. It goes with `typeset` of the page. There is none in development, where a page then asks for
 * the pieces that the studio uses.
 */
export const templateSheet = async (
  lang: SiteLang,
  key: keyof TemplateSheets,
): Promise<string | undefined> => {
  const name = await siteFonts().then(
    (fonts) => fonts.templateSheet(lang, key),
    () => undefined,
  );
  return name && sheetAddress(name);
};
