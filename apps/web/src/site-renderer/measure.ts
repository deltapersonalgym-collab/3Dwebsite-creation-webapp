import type { SiteLang } from '@mirai/site-schema';

const isLatin = (letter: string) => letter <= '\u2e80';

/** Widths of bold letters in em, rather too wide than too narrow: the font depends on the device. */
function widthOf(letter: string): number {
  if (/\s/.test(letter)) return 0.28;
  if (/[\uac00-\ud7af]/.test(letter)) return 0.94;
  if (!isLatin(letter)) return 1;
  if (/[MWmw@%&]/.test(letter)) return 0.9;
  if (/[A-Z]/.test(letter)) return 0.72;
  if (/[iljtfrI.,:;'\u2019!|()[\]-]/.test(letter)) return 0.38;
  return 0.62;
}

/** Longer runs do not fit on a line anyway. */
const MOST = { ja: 10.5, ko: 10, en: 13 };

/**
 * The widest part of a heading that should not be cut in two, in em: a phrase up to the next comma in
 * Japanese, a word in the languages that write spaces. Where somebody has written the line breaks, it
 * is a line. `tracking` is the letter spacing, `latin` how much wider than usual the Latin letters of the
 * typeface are.
 */
export function unbrokenWidth(text: string, lang: SiteLang, tracking = 0, latin = 1): number {
  const width = (part: string) =>
    [...part].reduce(
      (sum, letter) => sum + widthOf(letter) * (isLatin(letter) ? latin : 1) + tracking,
      0,
    );
  const fits = (part: string) => width(part) <= MOST[lang];
  const phrase = lang === 'ja' ? /(?<=[\u3001\u3002\uff0c\uff0e\uff01\uff1f])|\s+/ : /\s+/;
  const lines = text.trim().split(/\s*\n\s*/);
  const parts = lines.flatMap((line) =>
    lines.length > 1 && fits(line) ? [line] : line.split(phrase).filter(fits),
  );
  // A bold that the browser makes up itself is a little wider
  return 1.03 * Math.max(0, ...parts.map(width));
}
