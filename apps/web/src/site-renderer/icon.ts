import type { FontFamily, SiteDocument, SiteLang } from '@mirai/site-schema';
import { nearestWeight, weightsOf } from './fonts';
import { readableOn } from './tone';

/**
 * The icon that a site has until its owner chooses a picture: the first letter of its name, in its color and
 * its typeface. The publisher draws it (server/publish/icon.ts), the studio shows what it will look like.
 */
export interface InitialIcon {
  /** Nothing if the name has no letter that could stand for it. */
  letter: string | undefined;
  background: string;
  color: string;
  font: FontFamily;
  weight: number;
}

/** What a company is, not what it is called. 株式会社アトリエ光 is known as アトリエ光. */
const FORMS =
  /^(?:(?:(?:株式|有限|合同|合資|合名|相互)会社|(?:一般|公益)?(?:社団|財団)法人|(?:医療|学校|宗教|社会福祉|特定非営利活動)法人|npo法人|the\s+|주식회사|유한회사|재단법인|사단법인)|[(（](?:株|有|同|주|유)[)）]|㈱|㈲|㈜)\s*/iu;
/** A light letter is gone at the 16 pixels of a tab. */
const HEAVY = 700;

/** The letter or number that a name begins with. */
export function initialOf(name: string): string | undefined {
  const own = name.trim().replace(FORMS, '');
  const letter = /[\p{L}\p{N}]\p{M}*/u.exec(own.normalize('NFC') || name)?.[0];
  return letter?.toLocaleUpperCase('en');
}

export function initialIcon({ meta, theme }: SiteDocument, lang: SiteLang): InitialIcon {
  const { headingFont, headingWeight = HEAVY } = theme.typography;
  return {
    letter: initialOf(meta.name),
    background: theme.colors.primary,
    color: readableOn(theme.colors.primary, '#ffffff'),
    font: headingFont,
    weight: nearestWeight(weightsOf(headingFont, lang), Math.max(headingWeight, HEAVY)),
  };
}
