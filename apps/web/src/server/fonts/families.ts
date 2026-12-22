import type { FamilyId } from '@/site-renderer/fonts';

/**
 * The files behind the families, one per weight, in npm packages that hold the complete typefaces.
 *
 * All of them are under the SIL Open Font License 1.1. The licence texts are in the packages and go into
 * the image with the files (scripts/build-site-fonts.ts). The names of the families here are our own:
 * the authors of some have reserved theirs for the unchanged typeface.
 */
export interface CutFile {
  package: string;
  file: string;
  /** Position in a variable font. */
  axes?: Record<string, number>;
}

const STYLES: Record<number, string> = {
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'SemiBold',
  700: 'Bold',
  800: 'ExtraBold',
  900: 'Black',
};
const google = (name: string, stem: string, weight: number): CutFile => ({
  package: `@expo-google-fonts/${name}`,
  file: `${weight}${STYLES[weight]}/${stem}_${weight}${STYLES[weight]}.ttf`,
});
const cuts = (name: string, stem: string, ...weights: number[]) =>
  Object.fromEntries(weights.map((w) => [w, google(name, stem, w)]));
const fontsource = (name: string, part: string, ...weights: number[]) =>
  Object.fromEntries(
    weights.map((w) => [
      w,
      { package: `@fontsource/${name}`, file: `files/${name}-${part}-${w}-normal.woff2` },
    ]),
  );
/** Wide, and as heavy as the Japanese and Korean cuts it stands next to. */
const mona = (wght: number): CutFile => ({
  package: '@fontsource-variable/mona-sans',
  file: 'files/mona-sans-latin-wdth-normal.woff2',
  axes: { wdth: 112, wght },
});

export const FAMILIES: Record<FamilyId, Record<number, CutFile>> = {
  'geo-ja': cuts('line-seed-jp', 'LINESeedJP', 400, 700, 800),
  'geo-ko': fontsource('line-seed-sans-kr', 'korean', 400, 700),
  'calm-la': cuts('albert-sans', 'AlbertSans', 300, 400, 500, 700, 900),
  'calm-ja': cuts('zen-kaku-gothic-new', 'ZenKakuGothicNew', 300, 400, 500, 700, 900),
  'clear-ko': fontsource('pretendard', 'latin', 300, 400, 500, 700, 800, 900),
  'plain-la': cuts('inter', 'Inter', 300, 400, 500, 600, 700, 900),
  'plain-ja': cuts('noto-sans-jp', 'NotoSansJP', 300, 400, 500, 600, 700, 900),
  'plain-ko': cuts('noto-sans-kr', 'NotoSansKR', 300, 400, 500, 600, 700, 900),
  'tech-la': cuts('ibm-plex-sans', 'IBMPlexSans', 300, 400, 500, 600, 700),
  'tech-ja': cuts('ibm-plex-sans-jp', 'IBMPlexSansJP', 300, 400, 500, 600, 700),
  'tech-ko': cuts('ibm-plex-sans-kr', 'IBMPlexSansKR', 300, 400, 500, 600, 700),
  'legible-ja': cuts('biz-udpgothic', 'BIZUDPGothic', 400, 700),
  'book-la': cuts('eb-garamond', 'EBGaramond', 400, 500, 600, 700, 800),
  'book-ja': cuts('shippori-mincho', 'ShipporiMincho', 400, 500, 600, 700, 800),
  'book-ko': cuts('gowun-batang', 'GowunBatang', 400, 700),
  'classic-la': cuts('spectral', 'Spectral', 400, 500, 600, 700, 800),
  'classic-ja': cuts('zen-old-mincho', 'ZenOldMincho', 400, 500, 600, 700, 900),
  'classic-ko': cuts('nanum-myeongjo', 'NanumMyeongjo', 400, 700, 800),
  'round-la': cuts('nunito', 'Nunito', 300, 400, 500, 700, 900),
  'round-ja': cuts('zen-maru-gothic', 'ZenMaruGothic', 300, 400, 500, 700, 900),
  // No open Korean typeface has a round regular and a round bold
  'round-ko': {
    400: google('gowun-dodum', 'GowunDodum', 400),
    700: google('jua', 'Jua', 400),
  },
  'heavy-ja': { 900: google('dela-gothic-one', 'DelaGothicOne', 400) },
  'heavy-ko': { 900: google('black-han-sans', 'BlackHanSans', 400) },
  'wide-la': { 400: mona(400), 700: mona(640), 800: mona(760) },
};

/** One cut of a family, such as "calm-ja-400". The name stands in addresses and in the file itself. */
export type FaceId = `${FamilyId}-${number}`;
export const faceId = (family: FamilyId, weight: number): FaceId => `${family}-${weight}`;
export const FACE_IDS = Object.entries(FAMILIES).flatMap(([family, files]) =>
  Object.keys(files).map((weight) => faceId(family as FamilyId, Number(weight))),
);
export const isFace = (name: string): name is FaceId => (FACE_IDS as string[]).includes(name);
export const familyOf = (face: FaceId): FamilyId => face.replace(/-\d+$/, '') as FamilyId;
export const fileOf = (face: FaceId): CutFile => FAMILIES[familyOf(face)][Number(face.slice(-3))]!;
export const weightsIn = (family: FamilyId): number[] => Object.keys(FAMILIES[family]).map(Number);
