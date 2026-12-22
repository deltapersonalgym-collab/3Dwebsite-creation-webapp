// Written by `pnpm fonts:build`. Do not edit.
import type { UiLocale } from '@/i18n/locales';

/** The headline typeface of each language, with exactly the letters of its headlines. */
export const HEADLINE_FONTS: Record<UiLocale, { url: string; letters: string }> = {
  ja: {
    url: '/fonts/headline-ja-8867555b99.woff2',
    letters:
      ' 13D、。あえおかがきくけこしすせたちつづてでとなにのはふへまみむもよらりるれわをんアイウォクサザシジストバフブプベペポマラリルロンー中事仕会体作像元先光入公内出利制動取品商問基変字完定室展店引後成手打掛文料方明替材案次法済無特用画発示社立約組編表製見規記試説質身選金開集額',
  },
  en: {
    url: '/fonts/headline-en-6a793e93e6.woff2',
    letters: ' ,.3ABCDEFHLMOPQRSTWYabcdefghiklmnoprstuvwxy',
  },
  ko: {
    url: '/fonts/headline-ko-fd558e2ca3.woff2',
    letters:
      ' ,.3D가개겁것고골곳공과관구그글금기까꾸나내넣는니다달대덮도된뒤드들디따라로롤료를리립만매먼명목무문묻미바방보볼브빛사상서설성세소속수스습시실쓰액앱약어업에열오완요용우움웹으음의이인일입있자장재저전접정제조주지직질집처체쳐출침크튜트페편폰품하한할해행회휴',
  },
};
