import type { Theme } from '@mirai/site-schema';

/** Space above and below a section that does not set its own, in CSS pixels on a computer. */
export const SPACING_PX: Record<Theme['spacing'], number> = { compact: 56, regular: 88, airy: 136 };
/** Share of it that is left on a phone. */
export const PHONE_SPACING = 0.66;
