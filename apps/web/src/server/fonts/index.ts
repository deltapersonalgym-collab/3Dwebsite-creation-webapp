import type { SiteLang } from '@mirai/site-schema';
import { sheetAddress } from '@/site-renderer/fonts';
import { getConfig } from '../config';
import { fontLibrary, once, packedFonts, type FontSource } from './library';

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
 * A stylesheet with the typefaces of all templates in a language, for places that show them at once. There
 * is none in development, where each template then asks for its own.
 */
export const templateSheet = async (lang: SiteLang): Promise<string | undefined> => {
  const name = await siteFonts().then(
    (fonts) => fonts.templateSheet(lang),
    () => undefined,
  );
  return name && sheetAddress(name);
};
