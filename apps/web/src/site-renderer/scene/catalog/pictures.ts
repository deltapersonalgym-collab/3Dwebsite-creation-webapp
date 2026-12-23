/**
 * What the screens, prints and labels show until the customer puts in a picture: plain layouts and
 * shapes in the brand color, without words. Drawn in the browser, so there is nothing to download.
 */
import { OBJECT_CATALOG, type ObjectKey } from '@mirai/site-schema';
import { CanvasTexture, SRGBColorSpace } from 'three';

export interface PictureColors {
  primary: string;
  surface: string;
  text: string;
}
type Ctx = CanvasRenderingContext2D;
type Draw = (c: Ctx, w: number, h: number, k: PictureColors) => void;

const INK = '#151515';
const PAPER = '#fbfbfa';
const SOFT = '#e4e4e2';

const fill = (c: Ctx, color: string, x: number, y: number, w: number, h: number, r = 0) => {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
};
const dot = (c: Ctx, color: string, x: number, y: number, r: number, from = 0, to = 2) => {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, from * Math.PI, to * Math.PI);
  c.fill();
};
const clipTo = (
  c: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  draw: () => void,
) => {
  c.save();
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.clip();
  draw();
  c.restore();
};

/** An arch, a sun and a base line: reads as a picture without showing anything in particular. */
const still = (c: Ctx, x: number, y: number, w: number, h: number, k: PictureColors) => {
  fill(c, k.primary, x, y, w, h);
  c.fillStyle = 'rgb(255 255 255 / 0.9)';
  const r = Math.min(w, h) * 0.24;
  const [ax, base] = [x + w * 0.38, y + h];
  c.beginPath();
  c.moveTo(ax - r, base);
  c.lineTo(ax - r, base - r * 1.25);
  c.arc(ax, base - r * 1.25, r, Math.PI, 0);
  c.lineTo(ax + r, base);
  c.fill();
  dot(c, INK, x + w * 0.68, base - r * 0.62, r * 0.62);
};

const app: Draw = (c, w, h, k) => {
  const u = w / 100;
  fill(c, PAPER, 0, 0, w, h);
  fill(c, INK, 8 * u, 7 * u, 14 * u, 2.4 * u, 2 * u);
  fill(c, INK, 80 * u, 7 * u, 12 * u, 2.4 * u, 2 * u);
  fill(c, INK, 8 * u, 21 * u, 52 * u, 6 * u, u);
  fill(c, INK, 8 * u, 30 * u, 36 * u, 6 * u, u);
  clipTo(c, 8 * u, 46 * u, 84 * u, 74 * u, 7 * u, () => still(c, 8 * u, 46 * u, 84 * u, 74 * u, k));
  for (let i = 0; i < 3; i++) {
    const y = (129 + i * 21) * u;
    fill(c, i === 0 ? k.primary : SOFT, 8 * u, y, 15 * u, 15 * u, 4 * u);
    fill(c, INK, 29 * u, y + 3 * u, (38 - i * 7) * u, 3 * u, u);
    fill(c, '#a9a9a6', 29 * u, y + 9 * u, (50 - i * 5) * u, 2.4 * u, u);
  }
  fill(c, INK, 8 * u, h - 24 * u, 84 * u, 14 * u, 7 * u);
  fill(c, PAPER, 38 * u, h - 18.4 * u, 24 * u, 2.8 * u, u);
};

const site: Draw = (c, w, h, k) => {
  const u = w / 160;
  fill(c, PAPER, 0, 0, w, h);
  dot(c, INK, 10 * u, 9 * u, 2.4 * u);
  [104, 118, 132].forEach((x) => fill(c, INK, x * u, 8.2 * u, 9 * u, 1.6 * u, u));
  fill(c, INK, 8 * u, 32 * u, 54 * u, 7.4 * u, u);
  fill(c, INK, 8 * u, 43 * u, 40 * u, 7.4 * u, u);
  fill(c, '#a9a9a6', 8 * u, 58 * u, 48 * u, 2 * u, u);
  fill(c, '#a9a9a6', 8 * u, 63 * u, 41 * u, 2 * u, u);
  fill(c, k.primary, 8 * u, 74 * u, 27 * u, 9.6 * u, 4.8 * u);
  fill(c, PAPER, 15 * u, 78 * u, 13 * u, 1.7 * u, u);
  clipTo(c, 76 * u, 22 * u, 76 * u, 70 * u, 3 * u, () =>
    still(c, 76 * u, 22 * u, 76 * u, 70 * u, k),
  );
};

/** Large shapes on a grid of quarters, for frames, posters and covers. */
const print: Draw = (c, w, h, k) => {
  fill(c, PAPER, 0, 0, w, h);
  const m = w * 0.09;
  const s = (w - m * 2) / 2;
  const top = h - m - s * 2;
  fill(c, k.primary, m, top, s, s);
  c.fillStyle = INK;
  c.beginPath();
  c.moveTo(m + s, top + s);
  c.arc(m + s, top + s, s, -Math.PI / 2, 0);
  c.fill();
  dot(c, INK, m + s / 2, top + s * 1.5, s / 2);
  c.fillStyle = k.primary;
  c.beginPath();
  c.moveTo(m + s, top + s * 2);
  c.arc(m + s, top + s * 2, s, -Math.PI / 2, 0);
  c.fill();
  fill(c, INK, m, m, s * 1.1, w * 0.03);
  fill(c, INK, m, m + w * 0.055, s * 0.7, w * 0.03);
};

const bankCard: Draw = (c, w, h, k) => {
  fill(c, k.primary, 0, 0, w, h);
  dot(c, 'rgb(255 255 255 / 0.16)', w * 0.86, h * 0.1, h * 0.72);
  dot(c, 'rgb(255 255 255 / 0.16)', w * 1.02, h * 0.62, h * 0.6);
  fill(c, '#e9e3d2', w * 0.075, h * 0.36, w * 0.13, h * 0.17, h * 0.03);
  [0, 1, 2, 3].forEach((i) =>
    fill(c, 'rgb(255 255 255 / 0.92)', w * (0.075 + i * 0.155), h * 0.68, w * 0.12, h * 0.045, 4),
  );
  fill(c, 'rgb(255 255 255 / 0.92)', w * 0.075, h * 0.82, w * 0.26, h * 0.035, 4);
};

/** The front of a box: two lines on top, an arch standing on the lower edge. */
const boxFront: Draw = (c, w, h, k) => {
  fill(c, PAPER, 0, 0, w, h);
  const m = w * 0.1;
  fill(c, INK, m, m, w * 0.46, w * 0.034);
  fill(c, INK, m, m + w * 0.066, w * 0.28, w * 0.034);
  const r = w * 0.31;
  const top = h * 0.4 + r;
  c.fillStyle = k.primary;
  c.beginPath();
  c.moveTo(w / 2 - r, h);
  c.lineTo(w / 2 - r, top);
  c.arc(w / 2, top, r, Math.PI, 0);
  c.lineTo(w / 2 + r, h);
  c.fill();
  dot(c, PAPER, w / 2, top + r * 0.12, r * 0.42);
};

/** A label: one disc, two lines, lots of paper. */
const label: Draw = (c, w, h, k) => {
  fill(c, PAPER, 0, 0, w, h);
  const r = Math.min(w, h) * 0.2;
  dot(c, k.primary, w / 2, h * 0.36, r);
  dot(c, INK, w / 2, h * 0.36, r, 0, 1);
  const line = Math.max(2, h * 0.016);
  fill(c, INK, w / 2 - r * 1.1, h * 0.68, r * 2.2, line * 1.7);
  fill(c, INK, w / 2 - r * 0.7, h * 0.68 + line * 4, r * 1.4, line);
};

const DRAW: Partial<Record<ObjectKey, Draw>> = {
  phone: app,
  tablet: app,
  laptop: site,
  browser: site,
  card: bankCard,
  frame: print,
  poster: print,
  book: print,
  package: boxFront,
  bottle: label,
  can: label,
};

export function defaultPicture(key: ObjectKey, colors: PictureColors): CanvasTexture | null {
  const draw = DRAW[key];
  const aspect = OBJECT_CATALOG[key].imageAspect;
  if (!draw || !aspect) return null;
  const canvas = document.createElement('canvas');
  const area = 820 * 820;
  canvas.width = Math.round(Math.sqrt(area * aspect));
  canvas.height = Math.round(canvas.width / aspect);
  const c = canvas.getContext('2d');
  if (!c) return null;
  draw(c, canvas.width, canvas.height, colors);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
