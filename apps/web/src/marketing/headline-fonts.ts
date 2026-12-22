// Written by `pnpm fonts:build`. Do not edit.
import type { UiLocale } from '@/i18n/locales';

/** The headline typeface of each language, with exactly the letters of its headlines. */
export const HEADLINE_FONTS: Record<UiLocale, { url: string; letters: string }> = {
  ja: {
    url: '/fonts/headline-ja-b9a998274e.woff2',
    letters:
      ' 13D、。あえおかがくけこしすせたちつてでとなにのはふへまみむもよらりるれわをんアイウクサザジストブプベペラリルロンー中事仕会体作像元先光入公内出制動品商問変字完室展店後成手打掛文料方明替材案次済無画発示社立組表製見試説質身選金開額',
  },
  en: {
    url: '/fonts/headline-en-131bb992f9.woff2',
    letters: ' ,.3ABCDEFHMOPQRSTWYabcdefghiklmnoprstuvwxy',
  },
  ko: {
    url: '/fonts/headline-ko-36218d098e.woff2',
    letters:
      ' ,.3D가개겁것고골곳공과구그글금기까꾸나내넣는니다달덮된뒤드들디따라로롤료를립만매먼명목무문묻미바보볼브빛사상서설성세소속수스시실쓰액앱어에열오완요용우움웹으음의이일입있자장재저전접제조주지직질집체쳐출크튜트페품하한해행회',
  },
};
