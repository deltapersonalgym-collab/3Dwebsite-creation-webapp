import type { SVGProps } from 'react';

/**
 * voxigon の管理画面のアイコン（20px の格子、線幅1.6、角は面取り）。外部のアイコン集は使わない。
 * 意味は隣の文言か aria-label で伝え、アイコン自体は読み上げない（aria-hidden）。
 */
const P: Record<string, string> = {
  sites: 'M3 4.5h14v11H3zM3 8h14M6 6.2h.01M8 6.2h.01',
  assets: 'M3.5 4h13v12h-13zM3.5 13l4-4 3.5 3.5 2-2 3.5 3.5M12.5 7.5h.01',
  reviews: 'M4 10.5l3.5 3.5L16 5.5',
  members:
    'M7.5 9.5a3 3 0 100-6 3 3 0 000 6zM2.5 16.5c.6-2.8 2.6-4.5 5-4.5s4.4 1.7 5 4.5M13 9.3a2.5 2.5 0 000-5M15 12.4c1.3.7 2.2 2.1 2.5 4.1',
  audit: 'M5 3.5h7.5L15.5 6.5V16.5H5zM12.5 3.5v3h3M7.5 10h5.5M7.5 13h5.5',
  settings:
    'M10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4',
  billing: 'M2.5 5h15v10h-15zM2.5 8.5h15M5.5 12h3',
  support: 'M3.5 4.5h13v9h-7l-4 3v-3h-2z',
  developers: 'M7 6l-4 4 4 4M13 6l4 4-4 4M11 4.5l-2 11',
  undo: 'M7.5 5L4 8.5 7.5 12M4.5 8.5h7a4 4 0 010 8H9',
  redo: 'M12.5 5L16 8.5 12.5 12M15.5 8.5h-7a4 4 0 000 8H11',
  desktop: 'M2.5 4h15v9.5h-15zM7 16.5h6M10 13.5v3',
  mobile: 'M6.5 2.5h7v15h-7zM9.2 15h1.6',
  eye: 'M1.8 10S4.8 4.5 10 4.5 18.2 10 18.2 10 15.2 15.5 10 15.5 1.8 10 1.8 10zM10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  publish: 'M10 13.5V3.5M6 7.5l4-4 4 4M4 12.5v4h12v-4',
  pages: 'M5 2.5h7l3 3v12H5zM12 2.5v3h3',
  layers: 'M10 3l7.5 4L10 11 2.5 7zM2.5 10.5L10 14.5l7.5-4M2.5 14L10 18l7.5-4',
  spark:
    'M10 2.5l1.6 4.9 4.9 1.6-4.9 1.6L10 15.5l-1.6-4.9L3.5 9l4.9-1.6zM15.5 14l.6 1.9 1.9.6-1.9.6-.6 1.9-.6-1.9-1.9-.6 1.9-.6z',
  history: 'M3.5 10a6.5 6.5 0 106.5-6.5c-2.3 0-4.3 1.2-5.5 3M3.5 3.5v3h3M10 6.5V10l2.5 1.5',
  chevronDown: 'M5.5 8l4.5 4.5L14.5 8',
  chevronRight: 'M8 5.5l4.5 4.5L8 14.5',
  chevronLeft: 'M12 5.5L7.5 10l4.5 4.5',
  close: 'M5 5l10 10M15 5L5 15',
  plus: 'M10 4v12M4 10h12',
  trash: 'M4 5.5h12M8 5.5V3.5h4v2M5.5 5.5l.8 11h7.4l.8-11',
  drag: 'M7.5 5h.01M12.5 5h.01M7.5 10h.01M12.5 10h.01M7.5 15h.01M12.5 15h.01',
  lock: 'M5 9h10v8H5zM7 9V6.5a3 3 0 016 0V9',
  globe:
    'M10 17.5a7.5 7.5 0 100-15 7.5 7.5 0 000 15zM2.5 10h15M10 2.5c2 2.1 3 4.6 3 7.5s-1 5.4-3 7.5c-2-2.1-3-4.6-3-7.5s1-5.4 3-7.5z',
  check: 'M4.5 10.5l3.5 3.5 7.5-8',
  alert: 'M10 3l8 14H2zM10 8.5v3.5M10 14.5h.01',
  cube: 'M10 2.5l6.5 3.7v7.6L10 17.5l-6.5-3.7V6.2zM3.5 6.2L10 10l6.5-3.8M10 10v7.5',
  text: 'M4 5V3.5h12V5M10 3.5v13M7.5 16.5h5',
  image: 'M3 4h14v12H3zM3 13l4-4 3 3 2-2 5 4M12.5 7.5h.01',
  button: 'M2.5 6.5h15v7h-15zM6 10h8',
  section: 'M3 3.5h14M3 16.5h14M3 7h14v6H3z',
  panelLeft: 'M3 3.5h14v13H3zM7.5 3.5v13',
  panelRight: 'M3 3.5h14v13H3zM12.5 3.5v13',
  more: 'M5 10h.01M10 10h.01M15 10h.01',
  external: 'M11 3.5h5.5V9M16.5 3.5L9 11M14 11.5v5H3.5V6h5',
  move: 'M10 2.5v15M2.5 10h15M7.5 5L10 2.5 12.5 5M7.5 15l2.5 2.5 2.5-2.5M5 7.5L2.5 10 5 12.5M15 7.5l2.5 2.5-2.5 2.5',
  rotate: 'M15.5 10a5.5 5.5 0 11-1.6-3.9M15.5 3.5v3h-3',
  menu: 'M3 5.5h14M3 10h14M3 14.5h14',
  language:
    'M3 4.5h8M7 3v1.5M5 4.5c0 3 2 5.5 5 6.5M9 4.5c-.5 3-2.5 5.5-6 6.5M10.5 17l3-7.5 3 7.5M11.5 14.5h4',
  logout: 'M8 4H4v12h4M12 6.5L15.5 10 12 13.5M15.5 10H8',
};
export type IconName = keyof typeof P;

export function Icon({
  name,
  size = 18,
  ...rest
}: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={P[name]} />
    </svg>
  );
}
