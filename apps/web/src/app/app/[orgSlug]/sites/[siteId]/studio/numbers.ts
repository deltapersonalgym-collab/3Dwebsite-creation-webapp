/** Digits after the point that a step needs: 1 → 0, 0.05 → 2. */
export function digitsOf(step: number): number {
  const s = String(step);
  return s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
}

export function round(n: number, digits: number): number {
  const f = 10 ** digits;
  // Adding 0 turns -0 into 0
  return Math.round((n + Number.EPSILON) * f) / f + 0;
}

/**
 * Reads what a person typed into a number field: full-width digits, a unit behind the number, and
 * one calculation such as `120/2`. Null when it is not a number.
 */
export function readNumber(text: string): number | null {
  const s = text
    .normalize('NFKC')
    .replace(/[\s,]/g, '')
    .replace(/[−–ー]/g, '-')
    .replace(/[^\d.+\-*/]+$/, '');
  const m = /^(-?\d*\.?\d+)(?:([+\-*/])(-?\d*\.?\d+))?$/.exec(s);
  if (!m) return null;
  const a = Number(m[1]);
  if (!m[2]) return Number.isFinite(a) ? a : null;
  const b = Number(m[3]);
  const n = { '+': a + b, '-': a - b, '*': a * b, '/': a / b }[m[2] as '+' | '-' | '*' | '/'];
  return Number.isFinite(n) ? n : null;
}

/* ---- colors ---- */

export interface Hsv {
  /** 0–360 */
  h: number;
  /** 0–1 */
  s: number;
  /** 0–1 */
  v: number;
}

/** `#abc`, `abc123` and full-width input as `#aabbcc`. Null when it is not a color. */
export function readHex(text: string): string | null {
  const s = text.normalize('NFKC').trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(s)) return `#${s}`;
  if (/^[0-9a-f]{3}$/.test(s)) return `#${[...s].map((c) => c + c).join('')}`;
  return null;
}

export function hexToHsv(hex: string): Hsv {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255) as [
    number,
    number,
    number,
  ];
  const v = Math.max(r, g, b);
  const d = v - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (v === r) h = ((g - b) / d + 6) % 6;
    else if (v === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: h * 60, s: v ? d / v : 0, v };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${[f(5), f(3), f(1)]
    .map((x) =>
      Math.round(x * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}
