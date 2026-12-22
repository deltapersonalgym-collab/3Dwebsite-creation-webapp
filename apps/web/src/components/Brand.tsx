import type { SVGProps } from 'react';
import { PRODUCT_NAME } from '@/lib/brand';

// The outlines are the ones in public/brand (redrawn from the supplied logo by docs/brand/redraw.py).
// They are inlined so that the logo takes the color of the text around it.
const LOGO =
  'M339.36 55.20A201 201 0 1 0 198.77 401.99L97.47 160.10Z M356.81 74.02A201 201 0 0 1 289.28 381.58L178.37 174.25ZM467 126L513 126L569 244.5L625 126L671 126L586.5 294L551.5 294ZM674 210.5A90 90 0 1 1 854 210.5A90 90 0 1 1 674 210.5ZM712.2 210.5A51.8 51.8 0 1 0 815.8 210.5A51.8 51.8 0 1 0 712.2 210.5ZM865.5 126L913 126L954.5 180.5L996 126L1043.5 126L979 210L1045 294L997.5 294L954.5 239.5L911.5 294L864 294L930 210ZM1073 126L1112.5 126L1112.5 294L1073 294ZM1069.15 78.2A23.6 23.6 0 1 1 1116.35 78.2A23.6 23.6 0 1 1 1069.15 78.2ZM1145.4 211A90 90 0 1 1 1325.4 211A90 90 0 1 1 1145.4 211ZM1186.5 211A53.5 53.5 0 1 0 1293.5 211A53.5 53.5 0 1 0 1186.5 211ZM1296.5 126H1337V275A98 98 0 0 1 1239 373A114.5 114.5 0 0 1 1152.5 333.5L1179 307.5A69.5 69.5 0 0 0 1235.5 335.5A61 61 0 0 0 1296.5 274.5ZM1365.4 211.5A90 90 0 1 1 1545.4 211.5A90 90 0 1 1 1365.4 211.5ZM1403.6 211.5A51.8 51.8 0 1 0 1507.2 211.5A51.8 51.8 0 1 0 1403.6 211.5ZM1575 294V126H1614.5V148.1A70 70 0 0 1 1739 192V294H1700V199A42.6 42.6 0 0 0 1614.8 199V294Z';
const SYMBOL =
  'M339.36 55.20A201 201 0 1 0 198.77 401.99L97.47 160.10Z M356.81 74.02A201 201 0 0 1 289.28 381.58L178.37 174.25Z';

/** The voxigon logo with the wordmark. */
export function Logo({ height = 20, ...rest }: { height?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 1740 402"
      width={(height * 1740) / 402}
      height={height}
      fill="currentColor"
      role="img"
      aria-label={PRODUCT_NAME}
      {...rest}
    >
      <path d={LOGO} />
    </svg>
  );
}

/** The voxigon symbol on its own. */
export function BrandSymbol({ size = 20, ...rest }: { size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 402 402"
      width={size}
      height={size}
      fill="currentColor"
      role="img"
      aria-label={PRODUCT_NAME}
      {...rest}
    >
      <path d={SYMBOL} />
    </svg>
  );
}
