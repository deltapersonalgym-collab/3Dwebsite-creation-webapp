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

/** Places where the browser sets a gap of its own (text-autospace), an eighth of an em each. */
const GAPS =
  /[\u3005-\u30ff\u3400-\u9fff](?=[\p{Script=Latin}\p{Nd}])|[\p{Script=Latin}\p{Nd}](?=[\u3005-\u30ff\u3400-\u9fff])/gu;
const gapsIn = (part: string) => (part.match(GAPS)?.length ?? 0) / 8;

/**
 * Where a Japanese line may end without cutting a phrase in two: after a comma or a full stop, unless
 * what follows may not begin a line.
 */
const PHRASE_END =
  /(?<=[\u3001\u3002\uff0c\uff0e\uff01\uff1f])(?![\s\u3001\u3002\uff0c\uff0e\uff01\uff1f\u300d\u300f\u3011\uff09\u3015\uff3d\uff5d\u3009\u300b\u2019\u201d\u2026\u30fb\u30fc])/;
/** The phrases of a Japanese text. Together they are the text. */
export const phrases = (text: string) => text.split(PHRASE_END);

/** Longer runs do not fit on a line anyway. */
const MOST = { ja: 10.5, ko: 10, en: 13 };

/**
 * The parts of a heading that should not be cut in two: a phrase up to the next comma in Japanese, a
 * word in the languages that write spaces. Where somebody has written the line breaks, it is a line.
 * `widest` is the width in em of the widest one that fits on a line, `whole` says that all of them do.
 * `tracking` is the letter spacing, `latin` how much wider than usual the Latin letters of the typeface
 * are.
 */
export function unbroken(text: string, lang: SiteLang, tracking = 0, latin = 1) {
  const width = (part: string) =>
    [...part].reduce(
      (sum, letter) => sum + widthOf(letter) * (isLatin(letter) ? latin : 1) + tracking,
      gapsIn(part),
    );
  const fits = (part: string) => width(part) <= MOST[lang];
  // A no-break space holds two words together
  const cut = (line: string) =>
    (lang === 'ja' ? phrases(line) : [line]).flatMap((part) => part.split(/[^\S\u00a0]+/));
  const lines = text.trim().split(/\s*\n\s*/);
  const parts = lines.flatMap((line) =>
    lines.length > 1 && fits(line) ? [line] : cut(line).filter(Boolean),
  );
  return {
    // A bold that the browser makes up itself is a little wider
    widest: 1.03 * Math.max(0, ...parts.filter(fits).map(width)),
    whole: parts.length > 0 && parts.every(fits),
  };
}
