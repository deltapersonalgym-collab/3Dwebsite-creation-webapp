/** Text colors that stay readable on whatever is behind them (WCAG 2.2, 1.4.3). */
const INK = '#111111';
const WHITE = '#ffffff';

export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const part = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * part(n >> 16) + 0.7152 * part((n >> 8) & 255) + 0.0722 * part(n & 255);
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The preferred color where it reads well on the background, otherwise white or near-black. */
export function readableOn(background: string, preferred: string): string {
  if (contrast(preferred, background) >= 4.5) return preferred;
  return contrast(WHITE, background) >= contrast(INK, background) ? WHITE : INK;
}

/** Mixes two colors the way a design tool does (in sRGB). */
export function mixHex(a: string, b: string, t: number): string {
  const part = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2]
    .map((i) => Math.round(part(a, i) + (part(b, i) - part(a, i)) * t))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}

/** What the browser draws itself (scroll bars, date pickers) follows the background of the site. */
export const colorScheme = (background: string): 'dark' | 'light' =>
  luminance(background) < 0.18 ? 'dark' : 'light';
