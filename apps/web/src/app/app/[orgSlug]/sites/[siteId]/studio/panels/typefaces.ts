import { HEADING_FONTS, SYSTEM_FONTS, type FontFamily } from '@mirai/site-schema';
import { partsOf, type FamilyId, type PageLang, type WebFont } from '@/site-renderer/fonts';

/** The typefaces in the order of the list, from the plain to the particular. */
export const FACES = [
  { group: 'sans', fonts: ['noto', 'biz', 'zen-kaku', 'plex', 'seed'] },
  { group: 'serif', fonts: ['shippori', 'zen-old'] },
  { group: 'rounded', fonts: ['maru'] },
  { group: 'headings', fonts: HEADING_FONTS },
  { group: 'device', fonts: SYSTEM_FONTS },
] as const satisfies { group: string; fonts: readonly FontFamily[] }[];

interface Credit {
  name: string;
  by: string;
}
const credit = (name: string, by: string): Credit => ({ name, by });
const authors = (name: string, year: number, project = name) =>
  credit(name, `${year} The ${project} Project Authors`);

/**
 * What the families are cut from, and who made it. A test compares this with the files. The names of the
 * sets are ours: some authors have reserved the names of their fonts for the complete ones.
 */
export const CREDITS: Record<FamilyId, Credit[]> = {
  'geo-ja': [credit('LINE Seed JP', 'LY Corporation')],
  'geo-ko': [credit('LINE Seed Sans KR', 'LY Corporation')],
  'calm-la': [authors('Albert Sans', 2021)],
  'calm-ja': [authors('Zen Kaku Gothic New', 2022, 'Zen')],
  'clear-ko': [credit('Pretendard', '2023 Kil Hyung-jin')],
  'plain-la': [authors('Inter', 2016)],
  'plain-ja': [credit('Noto Sans JP', '2014-2021 Adobe')],
  'plain-ko': [credit('Noto Sans KR', '2014-2021 Adobe')],
  'tech-la': [credit('IBM Plex Sans', '2019 IBM Corp.')],
  'tech-ja': [credit('IBM Plex Sans JP', '2018 IBM Corp.')],
  'tech-ko': [credit('IBM Plex Sans KR', '2018 IBM Corp.')],
  'legible-ja': [authors('BIZ UDPGothic', 2022, 'BIZ UDGothic')],
  'book-la': [authors('EB Garamond', 2017)],
  'book-ja': [authors('Shippori Mincho', 2021)],
  'book-ko': [authors('Gowun Batang', 2021)],
  'classic-la': [authors('Spectral', 2017)],
  'classic-ja': [authors('Zen Old Mincho', 2021)],
  'classic-ko': [credit('Nanum Myeongjo', '2010 NHN Corporation')],
  'round-la': [authors('Nunito', 2014)],
  'round-ja': [credit('Zen Maru Gothic', '2021 The Zen Maru Gothic Authors')],
  'round-ko': [authors('Gowun Dodum', 2021), authors('Jua', 2018, 'BM JUA')],
  'heavy-ja': [authors('Dela Gothic One', 2020, 'Dela Gothic')],
  'heavy-ko': [authors('Black Han Sans', 2015)],
  'wide-la': [authors('Mona Sans', 2022)],
};

/** The fonts behind a set on the pages of a language. */
export const creditsOf = (font: WebFont, page: PageLang): Credit[] =>
  partsOf(font, page).flatMap((part) => CREDITS[part.family]);
