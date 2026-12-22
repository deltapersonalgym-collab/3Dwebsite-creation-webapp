// Written by `pnpm fonts:build`. Do not edit.
import type { UiLocale } from '@/i18n/locales';

/** The headline typeface of each language, with exactly the letters of its headlines. */
export const HEADLINE_FONTS: Record<UiLocale, { url: string; letters: string }> = {
  ja: {
    url: '/fonts/headline-ja-b068358d5e.woff2',
    letters:
      ' 13D、。あえおかがくこしすせたちつてでとなにのはへまみむもよらるれをんアイウサザジトブプベペラリンー中事仕会体作像元先光入公内出制動品商問字完室展店後成手打文料明替材案次済無画発示社立組表製見試説質身選金開',
  },
  en: {
    url: '/fonts/headline-en-2b1e83fc31.woff2',
    letters: ' ,.3ABCDEHMOPQRSTWYabcdefghiklmnoprstuvwxy',
  },
  ko: {
    url: '/fonts/headline-ko-5b28d03eb9.woff2',
    letters:
      ' ,.3D가개것고골곳공과구그글금기까꾸나내는다된뒤드들디라로료를만매먼명목무문묻미바보볼브빛사상서설성세소속수스시실쓰앱어에오완요용우움웹으음의이일입있자장재저전접제조주지직질체쳐출튜트페품하한해행회',
  },
};
