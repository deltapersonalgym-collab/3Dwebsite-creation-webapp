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
