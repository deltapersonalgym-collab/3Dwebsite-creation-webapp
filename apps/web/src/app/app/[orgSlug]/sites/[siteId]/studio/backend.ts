import type { AssetRef, Change, SiteLang } from '@mirai/site-schema';
import type { UiLocale } from '@/i18n/locales';
import type { apiFetch } from '@/lib/api-client';
import type { Brief } from '@/lib/brief';
import type { DraftPayload } from '../studio-types';
import type { EditorApi, EditorStore } from './store';

export type AssetKind = 'image' | 'model' | 'video' | 'document' | 'font';

export interface LibraryAsset {
  asset: { id: string; name: string; kind: AssetKind; currentVersion: number; rights: string };
  version: {
    version: number;
    size: number;
    contentType: string;
    width: number | null;
    height: number | null;
    details: { model?: { triangles: number; animations: string[] } } | null;
  };
}

export interface LibraryState {
  assets: LibraryAsset[];
  status: 'loading' | 'ready' | 'failed';
  /** Files on their way into the library. */
  uploading: number;
}

/** The files a site can use. Every place that shows them reads this one list. */
export interface FileLibrary extends Watched<LibraryState> {
  load(): Promise<void>;
  /** Adds a file. Fails with the reason in words. */
  upload(file: File): Promise<LibraryAsset>;
  /** Address to load a file from. `thumb` is the small version of an image. */
  url(ref: AssetRef, thumb?: boolean): string | null;
}

export interface Watched<T> {
  get(): T;
  subscribe(listener: () => void): () => void;
}

/** Pages around the studio that belong to the site or its organization. */
export type Place =
  | 'publish'
  | 'preview'
  | 'facts'
  | 'forms'
  | 'insights'
  | 'extensions'
  | 'assets';

/**
 * Everything the studio needs from outside itself. `server-backend.ts` keeps the site of an
 * organization on the server. The one in `demo/` needs neither a server nor an account.
 *
 * What a backend cannot do fails like a request would, with an error for which the studio has a
 * dialog (`offer` in context.tsx). So nothing in the studio has to know where it runs.
 */
export interface StudioBackend {
  /** Reads and writes the document. */
  editor: EditorApi;
  /** The editing state, where it outlives the screen (open-stores.ts). Left out: a new one each time. */
  open?(draft: DraftPayload): EditorStore;
  /** What one revision changed. */
  changesOf(revisionId: string): Promise<Change[]>;
  files: FileLibrary;
  /** A request about the site, or about the organization it belongs to. */
  request<T>(
    of: 'site' | 'organization',
    path: string,
    init?: Parameters<typeof apiFetch>[1],
  ): Promise<T>;
  /** What was asked of the AI before the site was there. Left out: nothing can have been. */
  brief?: { read(): Brief | null; drop(): void };
  /** Address of a page around the studio, or null where nobody is signed in. */
  href(to: Place, page?: { slug: string; lang: SiteLang | null }): string | null;
  /** Where the symbol in the corner leads. Null: nowhere, the studio is a part of the page. */
  home: { href: string; /** Out of the studio, by loading a new document. */ out?: boolean } | null;
  /** Changes the language of the interface. Left out: with the account. Null: the page around does. */
  setLocale?: ((locale: UiLocale) => void) | null;
  /** Set if the work is kept in this browser: whether it is by now, or cannot be. */
  keeping?: Watched<'idle' | 'kept' | 'failed'>;
  /** Sites to begin with, where somebody only tries the studio out. */
  starts?: {
    current: string | null;
    templates: { key: string; name: Record<UiLocale, string> }[];
    /** Address of the studio with a template. */
    href(key: string): string;
    /** Begins the current one again. */
    again(store: EditorStore): Promise<void>;
  };
  /** Pages to read, where nobody has come past them at a sign-up. */
  legal?: { terms: string; privacy: string };
}

/** What somebody without an account wanted to use. */
export type AccountNeed = Place | 'ai' | 'draft' | 'translate' | 'members';

/** Thrown where the answer is an account. */
export class NeedsAccount extends Error {
  constructor(
    readonly need: AccountNeed,
    /** What somebody wrote to have a site made. */
    readonly brief?: string,
  ) {
    super(`needs an account: ${need}`);
    this.name = 'NeedsAccount';
  }
}
