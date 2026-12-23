import type { SVGProps } from 'react';

/**
 * voxigon's own icons: a 20 px grid, one line weight, no fills. The words next to an icon or an
 * aria-label carry the meaning, so the icon itself is hidden from screen readers.
 */
const P = {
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
  archive: 'M3 3.5h14v4H3zM4.5 7.5v9h11v-9M8 10.5h4',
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
  more: 'M4.5 10h.6M9.7 10h.6M14.9 10h.6',
  external: 'M11 3.5h5.5V9M16.5 3.5L9 11M14 11.5v5H3.5V6h5',
  move: 'M10 2.5v15M2.5 10h15M7.5 5L10 2.5 12.5 5M7.5 15l2.5 2.5 2.5-2.5M5 7.5L2.5 10 5 12.5M15 7.5l2.5 2.5-2.5 2.5',
  rotate: 'M15.5 10a5.5 5.5 0 11-1.6-3.9M15.5 3.5v3h-3',
  menu: 'M3 5.5h14M3 10h14M3 14.5h14',
  language:
    'M3 4.5h8M7 3v1.5M5 4.5c0 3 2 5.5 5 6.5M9 4.5c-.5 3-2.5 5.5-6 6.5M10.5 17l3-7.5 3 7.5M11.5 14.5h4',
  logout: 'M8 4H4v12h4M12 6.5L15.5 10 12 13.5M15.5 10H8',
  reset: 'M4.5 8.5a5.75 5.75 0 111 4.8M4 4.5v4h4',
  dropper:
    'M12 4.8l3.2 3.2M13.2 3.6a1.7 1.7 0 012.4 0l.8.8a1.7 1.7 0 010 2.4l-1.9 1.9-3.2-3.2zM11 6.5l-6.6 6.6-.9 3.4 3.4-.9L13.5 9',
  play: 'M6.5 4.2v11.6L15.8 10z',
  palette:
    'M10 2.8a7.2 7.2 0 100 14.4c1.3 0 1.7-.9 1.3-1.8-.5-1.2.3-2.4 1.6-2.4h2.2c1.2 0 2.1-1 2.1-2.3 0-4.4-3.2-7.9-7.2-7.9zM6.3 10h.01M8 6.6h.01M12 6.6h.01',
  textLeft: 'M3.5 5h13M3.5 10h8M3.5 15h11',
  textCenter: 'M3.5 5h13M6 10h8M4.5 15h11',
  boxLeft: 'M3.5 3.5v13M6.5 6.5h10v2.5h-10zM6.5 11.5h6V14h-6z',
  boxCenter: 'M10 3.5v3M10 9v2.5M10 14v2.5M5 6.5h10V9H5zM7 11.5h6V14H7z',
  boxRight: 'M16.5 3.5v13M3.5 6.5h10v2.5h-10zM7.5 11.5h6V14h-6z',
  boxTop: 'M3.5 3.5h13M6 6.5h2.5v10H6zM11.5 6.5H14v6h-2.5z',
  boxMiddle: 'M3.5 10H6M8.5 10h3M14 10h2.5M6 5h2.5v10H6zM11.5 7H14v6h-2.5z',
  boxBottom: 'M3.5 16.5h13M6 3.5h2.5v10H6zM11.5 7.5H14v6h-2.5z',
  copy: 'M7 7h9.5v9.5H7zM13 7V3.5H3.5V13H7',
  eyeOff:
    'M3.5 3.5l13 13M8 4.8c.6-.2 1.3-.3 2-.3 5.2 0 8.2 5.5 8.2 5.5s-.9 1.6-2.5 3.1M12.8 14.8c-.9.4-1.8.7-2.8.7-5.2 0-8.2-5.5-8.2-5.5s1.2-2.2 3.4-3.8',
  link: 'M8.3 11.7l3.4-3.4M9 6.3l2-2a3.3 3.3 0 014.7 4.7l-2 2M11 13.7l-2 2A3.3 3.3 0 014.3 11l2-2',
  keyboard:
    'M2.5 5h15v10h-15zM5.5 8h.01M8.5 8h.01M11.5 8h.01M14.5 8h.01M5.5 12h.01M8 12h4M14.5 12h.01',
  search: 'M9 14.5a5.5 5.5 0 100-11 5.5 5.5 0 000 11zM13 13l3.5 3.5',
  scale: 'M3.5 11v5.5H9M11 3.5h5.5V9M3.5 16.5l5-5M16.5 3.5l-5 5',
  pointer: 'M5 3.2l10.6 6.2-4.8 1.3-2.4 4.4z',
  sun: 'M10 13.3a3.3 3.3 0 100-6.6 3.3 3.3 0 000 6.6zM10 2v1.6M10 16.4V18M2 10h1.6M16.4 10H18M4.3 4.3l1.2 1.2M14.5 14.5l1.2 1.2M4.3 15.7l1.2-1.2M14.5 5.5l1.2-1.2',
  focus:
    'M3.5 7V3.5H7M13 3.5h3.5V7M16.5 13v3.5H13M7 16.5H3.5V13M10 12.2a2.2 2.2 0 100-4.4 2.2 2.2 0 000 4.4z',
  arrowUp: 'M10 16V4M5.5 8.5L10 4l4.5 4.5',
  arrowDown: 'M10 4v12M5.5 11.5L10 16l4.5-4.5',
  toTop: 'M4 3.5h12M10 16.5V7.5M6.2 11.2L10 7.5l3.8 3.7',
  unlock: 'M5 9h10v8H5zM7 9V6.3a3 3 0 015.7-1.2',
  form: 'M3.5 3.5h13V7h-13zM3.5 9.5h13V13h-13zM3.5 16h5',
  edit: 'M4 16h3L16 7l-3-3-9 9zM11.2 5.8l3 3',
  swap: 'M4 7h12M13 4l3 3-3 3M16 13H4M7 10l-3 3 3 3',
  stop: 'M5.5 5.5h9v9h-9z',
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
