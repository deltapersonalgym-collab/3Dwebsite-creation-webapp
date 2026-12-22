import type { SiteDocument, SiteLang } from '@mirai/site-schema';
import { uuid } from '@/lib/uuid';
import { firstRevision, type LocalRevision } from './local-editor';
import type { LocalFile } from './local-files';

/** A site made without an account: its history and its files. */
export interface Work {
  id: string;
  /** Template it began from. Null: the site on the landing page. */
  template: string | null;
  lang: SiteLang;
  /** Oldest first. The first one is the site as it began. */
  log: LocalRevision[];
  /** Newest first. */
  files: LocalFile[];
}

export const newWork = (o: {
  template: string | null;
  lang: SiteLang;
  document: SiteDocument;
  /** What the history says about the beginning. */
  summary: string;
}): Work => ({
  id: uuid(),
  template: o.template,
  lang: o.lang,
  log: [firstRevision(o.document, o.summary)],
  files: [],
});
