import localFont from 'next/font/local';

/**
 * Mona Sans (SIL Open Font License 1.1), cut down by scripts/build-fonts.ts and served from our own
 * host. It carries Latin letters and digits; Japanese and Korean text uses the device's typefaces.
 */
export const textFont = localFont({
  src: '../fonts/mona-sans-text.woff2',
  weight: '400 700',
  display: 'swap',
  variable: '--font-mona',
  adjustFontFallback: 'Arial',
});

/** Headlines and large numbers: wide and semibold, close to the letters of the wordmark. */
export const displayFont = localFont({
  src: '../fonts/mona-sans-display.woff2',
  weight: '600',
  display: 'swap',
  variable: '--font-mona-display',
  adjustFontFallback: 'Arial',
  preload: false,
});
