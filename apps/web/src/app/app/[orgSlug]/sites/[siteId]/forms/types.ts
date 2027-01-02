import type { UiLocale } from '@/i18n/locales';

export interface FormInfo {
  sectionId: string;
  pageTitle: string;
  heading: string;
  purpose: 'inquiry' | 'document_request' | 'reservation';
  purposeLabel: string;
  hasRequiredEmail: boolean;
  /** Visitors can fill it in, although the draft has lost it or asks for something else there */
  onlineOnly?: true;
}

export interface Recipient {
  id: string;
  email: string;
  state: 'member' | 'accepted' | 'waiting' | 'declined';
  askedAt: string | null;
  canAsk: boolean;
}

export interface SentDocument {
  sectionId: string;
  assetId: string;
  version: number;
  filename: string;
  latestVersion: number | null;
  missing: boolean;
}

export interface Settings {
  recipients: Recipient[];
  webhook: { url: string; host: string; paused: boolean; hasSecret: boolean } | null;
  documents: SentDocument[];
  forms: FormInfo[];
  /** Default language of the site */
  lang: UiLocale;
  pausedDeliveries: number;
}

/** What each part of the settings needs to change them */
export interface Editing {
  base: string;
  settings: Settings;
  /** Shows what the server has saved */
  onChange: (s: Settings) => void;
  reload: () => Promise<unknown>;
}
