import type { UiLocale } from '@/i18n/locales';
import type { ProcessorRole } from '@/lib/legal';

/** A paragraph, numbered paragraphs, points, or lines with a name. `[words](/path)` is a link. */
export type LegalBlock =
  | string
  | { steps: string[] }
  | { points: string[] }
  | { rows: [name: string, text: string][] };

export interface LegalText {
  lead?: string;
  sections: { heading?: string; blocks: LegalBlock[] }[];
}

/** What the texts take from the settings, so that a page never says something else than the product does. */
export interface LegalFacts {
  seller: string;
  representative: string;
  address: string;
  phone: string;
  email: string;
  /** `ai` is missing where the product has no AI. Nothing in the texts then speaks of it */
  processors: Record<Exclude<ProcessorRole, 'ai'>, string> & { ai?: string };
  days: {
    /** From a failed payment to the first restrictions */
    grace: number;
    /** From the end of a contract to the deletion of the sites */
    retention: number;
    /** From asking for the deletion of an organization to the deletion */
    deletion: number;
    mail: number;
    exports: number;
    sales: number;
    /** The longest that a login lasts */
    login: number;
  };
}

/** Parts that only stand in the text when `condition` holds */
export const when = <T>(condition: unknown, ...parts: T[]): T[] => (condition ? parts : []);

/** The Japanese text is the binding one. The others say the same, block by block. */
export type LegalDocument = Record<UiLocale, (facts: LegalFacts) => LegalText>;
