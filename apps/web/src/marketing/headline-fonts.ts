// Written by `pnpm fonts:build`. Do not edit.
import type { UiLocale } from '@/i18n/locales';

/** The headline typeface of each language, with exactly the letters of its headlines. */
export const HEADLINE_FONTS: Record<UiLocale, { url: string; letters: string }> = {
  ja: {
    url: '/fonts/headline-ja-0e25a7171d.woff2',
    letters:
      ' 13D、。あえおかがくこしたつてでとなにのはへまみむもよらるれをんアイウサザジトブプベペラリンー中事仕会作像元先入公内出制動品商問字完室展店後成手文料明替案次済無画発示社組表製説質身選金開',
  },
  en: {
    url: '/fonts/headline-en-4498b7f039.woff2',
    letters: ' ,.3ABCDEHMOPQSTWYabcdefghiklmnoprstuvwxy',
  },
  ko: {
    url: '/fonts/headline-ko-eac572d9e1.woff2',
    letters:
      ' ,.3D가개고골곳공과구그글금까꾸나내는다된뒤드들디라로료를만매먼명무문묻미바보브사상서설성세소속스시실앱어에오완요용우웹으음의이일있자장저전접제조주지직질출튜트페품하한행회',
  },
};
