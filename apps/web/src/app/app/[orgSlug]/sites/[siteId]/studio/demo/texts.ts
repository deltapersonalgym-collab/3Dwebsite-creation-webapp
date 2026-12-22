import type { Messages } from '@/i18n/messages';

/** The texts that the studio without an account can show. A page around it needs no others. */
export const DEMO_TEXTS = [
  'canvas',
  'common',
  'demo',
  'editor',
  'errors',
  'inspector',
  'panels',
  'studio',
  'upgrade',
] as const satisfies readonly (keyof Messages)[];
