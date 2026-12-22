import { getConfig } from '../config';
import { fontLibrary, packedFonts, type FontLibrary, type FontSource } from './library';

async function source(): Promise<FontSource> {
  const directory = getConfig().FONTS_DIR;
  if (process.env.NODE_ENV === 'production') return packedFonts(directory ?? 'dist/fonts');
  if (directory) return packedFonts(directory);
  const { packageFonts } = await import('./packages');
  return packageFonts();
}

let library: Promise<FontLibrary> | undefined;
/** The typefaces of the sites on this server. */
export const siteFonts = (): Promise<FontLibrary> => (library ??= source().then(fontLibrary));
