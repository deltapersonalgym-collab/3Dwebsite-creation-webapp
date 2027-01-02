// Written by `pnpm fonts:build`. Do not edit.
import type { UiLocale } from '@/i18n/locales';

/** The headline typeface of each language, with exactly the letters of its headlines. */
export const HEADLINE_FONTS: Record<UiLocale, { urls: string[]; letters: string }> = {
  ja: {
    urls: ['/fonts/headline-ja-00bd430eb3.woff2'],
    letters:
      ' 13DEeinprst、。あえおかがきくけこしすせそたちつづてでとなにのはふへまみむもよらりるれわをんアイウォクサザシジストバフブプベペポマラリルロンー上中事仕会体作像元先光入公内出利制動取品商問基変字完定室展店引後成手打掛文料方明替材案次法済無特用画発相示社立約組編葉表製見規言記試説談質身選金開集額',
  },
  en: {
    urls: ['/fonts/headline-en-6449632033.woff2'],
    letters: ' ,.3ABCDEFGHLMOPQRSTWYabcdefghiklmnoprstuvwxy',
  },
  ko: {
    urls: ['/fonts/headline-ko-latin-296cb8aa00.woff2', '/fonts/headline-ko-fac4aa0283.woff2'],
    letters:
      ' ,.3DEeinprst 가개걸것고골곳공과관구그글금기까꾸나내넣는니다달담덮도된둡뒤드들디따라로롤료를리립마만말매먼명목무문묻미바방보볼브빛사상서설성세소속수스습시실쓰액앱약어업에열오완요용우움웹위으음의이인일있자장재저전접정제젝조주지직질집처쳐출침크튜트페편폰품하한할합해행회',
  },
};
