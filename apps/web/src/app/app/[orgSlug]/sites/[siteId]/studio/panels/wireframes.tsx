import type { BasicSectionType, SectionVariant } from '@mirai/site-schema';

/** Tone of a block: heading, running text, picture, button. */
type Tone = 'h' | 't' | 'p' | 'b' | 'o';
type Block = [x: number, y: number, w: number, h: number, tone: Tone];

const lines = (x: number, y: number, w: number, n: number, gap = 3): Block[] =>
  Array.from({ length: n }, (_, i) => [x, y + i * gap, i === n - 1 ? w * 0.7 : w, 1, 't']);
const cells = (xs: number[], y: number, w: number, h: number, text = true): Block[] =>
  xs.flatMap((x): Block[] => [
    [x, y, w, h, 'p'],
    ...(text
      ? ([[x, y + h + 2, w * 0.8, 1.4, 'h'], ...lines(x, y + h + 5.4, w, 1)] as Block[])
      : []),
  ]);
const rows = (x: number, y: number, w: number, n: number, gap: number): Block[] =>
  Array.from({ length: n }, (_, i): Block[] => [
    [x, y + i * gap, w, 0.4, 't'],
    [x, y + i * gap + 2.2, w * 0.4, 1.4, 'h'],
  ]).flat();

/** Drawn on a field of 64 × 40, the proportions of the canvas. */
const FRAMES: Partial<Record<BasicSectionType, Partial<Record<SectionVariant | 'only', Block[]>>>> =
  {
    hero: {
      split: [
        [5, 11, 20, 3.4, 'h'],
        [5, 16, 15, 3.4, 'h'],
        ...lines(5, 22, 20, 2),
        [5, 28.5, 9, 3.6, 'b'],
        [32, 6, 27, 28, 'p'],
      ],
      stack: [
        [14, 6, 36, 3.6, 'h'],
        ...lines(20, 12, 24, 1),
        [27, 15.5, 10, 3.4, 'b'],
        [8, 22, 48, 18, 'p'],
      ],
    },
    text: {
      stack: [[14, 7, 22, 3, 'h'], ...lines(14, 14, 36, 6)],
      columns: [[5, 7, 22, 3, 'h'], ...lines(5, 16, 25, 5), ...lines(34, 16, 25, 5)],
      split: [[5, 8, 19, 3, 'h'], [5, 12.6, 13, 3, 'h'], ...lines(31, 8.6, 28, 7)],
    },
    features: {
      grid: [[5, 5, 20, 2.6, 'h'], ...cells([5, 24, 43], 12, 16, 14)],
      list: [[14, 5, 20, 2.6, 'h'], ...rows(14, 12, 36, 4, 6.6)],
      columns: [[5, 7, 18, 2.8, 'h'], [5, 11.4, 12, 2.8, 'h'], ...rows(31, 7, 28, 4, 7.4)],
      rows: [
        [5, 5, 20, 2.6, 'h'],
        ...[0, 1, 2].flatMap((i): Block[] => [
          [5, 12 + i * 9, 54, 0.4, 't'],
          [5, 14.6 + i * 9, 15, 1.6, 'h'],
          ...lines(31, 14.6 + i * 9, 28, 2, 2.6),
        ]),
      ],
    },
    specs: {
      only: [
        [14, 5, 16, 2.6, 'h'],
        ...[0, 1, 2, 3, 4].flatMap((i): Block[] => [
          [14, 12 + i * 5, 36, 0.4, 't'],
          [14, 14 + i * 5, 9, 1.2, 'h'],
          [31, 14 + i * 5, 15, 1.2, 't'],
        ]),
      ],
    },
    gallery: {
      grid: [...cells([5, 24, 43], 5, 16, 14, false), ...cells([5, 24, 43], 21.6, 16, 14, false)],
      masonry: [
        [5, 5, 16, 20, 'p'],
        [5, 27.6, 16, 9, 'p'],
        [24, 5, 16, 11, 'p'],
        [24, 18.6, 16, 18, 'p'],
        [43, 5, 16, 16, 'p'],
        [43, 23.6, 16, 13, 'p'],
      ],
      strip: [...cells([5, 28, 51], 9, 20, 22, false)],
    },
    cases: {
      grid: [[5, 5, 14, 2.6, 'h'], ...cells([5, 34], 11, 25, 18)],
      list: [
        [5, 5, 14, 2.6, 'h'],
        ...[0, 1].flatMap((i): Block[] => [
          [5, 11 + i * 14, 20, 11.6, 'p'],
          [29, 13 + i * 14, 18, 1.8, 'h'],
          ...lines(29, 17 + i * 14, 28, 2),
        ]),
      ],
      strip: [[5, 5, 14, 2.6, 'h'], ...cells([5, 33, 61], 11, 25, 18)],
    },
    cta: {
      stack: [
        [15, 12, 34, 3.6, 'h'],
        ...lines(21, 18.4, 22, 1),
        [21, 23, 10, 3.8, 'b'],
        [33, 23, 10, 3.8, 'o'],
      ],
      split: [
        [5, 15, 25, 3.6, 'h'],
        ...lines(5, 21.4, 20, 1),
        [37, 17, 10, 3.8, 'b'],
        [49, 17, 10, 3.8, 'o'],
      ],
    },
    faq: {
      list: [[14, 6, 18, 2.8, 'h'], ...rows(14, 13, 36, 4, 6.4)],
      split: [[5, 7, 17, 2.8, 'h'], [5, 11.4, 11, 2.8, 'h'], ...rows(31, 7, 28, 4, 7.4)],
    },
    contact_form: {
      stack: [
        [18, 5, 18, 2.8, 'h'],
        [18, 11, 28, 4, 'o'],
        [18, 17, 28, 4, 'o'],
        [18, 23, 28, 7.4, 'o'],
        [18, 32.4, 10, 3.6, 'b'],
      ],
      split: [
        [5, 8, 18, 2.8, 'h'],
        ...lines(5, 14, 18, 3),
        [31, 7, 28, 4, 'o'],
        [31, 13, 28, 4, 'o'],
        [31, 19, 28, 8, 'o'],
        [31, 29.4, 10, 3.6, 'b'],
      ],
    },
  };

/** A small drawing of an arrangement, so that it can be chosen by its shape. */
export function Wireframe({ type, variant }: { type: BasicSectionType; variant?: SectionVariant }) {
  const blocks = FRAMES[type]?.[variant ?? 'only'] ?? [];
  return (
    <svg
      className="vx-wire"
      viewBox="0 0 64 40"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      {blocks.map(([x, y, w, h, tone], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} data-tone={tone} />
      ))}
    </svg>
  );
}
