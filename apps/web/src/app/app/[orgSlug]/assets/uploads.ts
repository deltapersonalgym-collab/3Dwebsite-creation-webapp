'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { useLocale, useT } from '@/i18n/client';
import { apiUpload, ApiError } from '@/lib/api-client';
import { toAsset, type Asset, type Stored } from './asset';

/** A file on its way into the library */
export interface Upload {
  id: number;
  file: File;
  /** The asset that gets this file as its new version. Without it, the file becomes an asset of its own */
  replaces?: string;
  state: 'waiting' | 'sending' | 'saving' | 'failed' | 'done';
  /** How much of it has arrived, from 0 to 1 */
  sent: number;
  error?: unknown;
  asset?: Asset;
}

/** Enough at once to hide the pause between two files, few enough to leave the connection usable */
const LANES = 2;
const active = (u: Upload) => u.state === 'sending' || u.state === 'saving';
export const pending = (u: Upload) => u.state === 'waiting' || active(u);

const warn = (e: BeforeUnloadEvent) => e.preventDefault();

/**
 * The uploads of an organization. They go on while the person works on other pages of the workspace, and what became
 * of them is still here when the person comes back.
 */
class Uploads {
  private list: Upload[] = [];
  private listeners = new Set<() => void>();
  private stops = new Map<number, AbortController>();
  private settled = new Map<number, (u: Upload) => void>();
  private watcher: ((error: ApiError) => void) | null = null;
  private told = false;
  private last = 0;
  constructor(private readonly api: string) {}

  readonly get = () => this.list;
  readonly subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private set(list: Upload[]) {
    this.list = list;
    // Leaving would stop them: the browser asks first
    if (list.some(pending)) window.addEventListener('beforeunload', warn);
    else window.removeEventListener('beforeunload', warn);
    this.listeners.forEach((l) => l());
  }
  private change(id: number, patch: Partial<Upload>) {
    this.set(this.list.map((u) => (u.id === id ? { ...u, ...patch } : u)));
    const u = this.list.find((u) => u.id === id);
    if (!u || pending(u)) return;
    this.settled.get(id)?.(u);
    this.settled.delete(id);
  }

  /** Hears that the plan has no room, as long as the page is open: once, and again after more was added or retried */
  watch(onFull: (error: ApiError) => void) {
    this.watcher = onFull;
    return () => void (this.watcher = null);
  }

  /** `refuse` names what is wrong with a file before it is sent. Answers when all of them are through */
  add(
    files: File[],
    { replaces, refuse }: { replaces?: string; refuse: (f: File) => ApiError | null },
  ): Promise<Upload[]> {
    const added = files.map((file): Upload => {
      const error = refuse(file);
      return {
        id: ++this.last,
        file,
        replaces,
        sent: 0,
        ...(error ? { state: 'failed', error } : { state: 'waiting' }),
      };
    });
    const rest = replaces ? this.list.filter((u) => u.replaces !== replaces) : this.list;
    this.set([...added, ...rest]);
    this.told = false;
    const all = added.map((u) =>
      pending(u) ? new Promise<Upload>((r) => this.settled.set(u.id, r)) : u,
    );
    this.next();
    return Promise.all(all);
  }

  retry(id: number) {
    this.change(id, { state: 'waiting', sent: 0, error: undefined });
    this.told = false;
    this.next();
  }

  /** Stops it if it is under way, and forgets it */
  remove(id: number) {
    const u = this.list.find((u) => u.id === id);
    if (!u) return;
    this.set(this.list.filter((x) => x !== u));
    this.stops.get(id)?.abort();
    this.settled.get(id)?.({ ...u, state: 'failed' });
    this.settled.delete(id);
    this.next();
  }

  /** The asset is gone, so nothing of its uploads may bring it back */
  forget(assetId: string) {
    this.set(this.list.filter((u) => u.asset?.id !== assetId));
  }

  /** The last file goes first: the library lists the newest first, so the order stays as it was chosen */
  private next() {
    while (this.list.filter(active).length < LANES) {
      const u = this.list.findLast((u) => u.state === 'waiting');
      if (!u) return;
      void this.send(u);
    }
  }

  /** The plan has no room for a file of this size: larger ones need not be sent to learn the same */
  private full(error: ApiError, size: number) {
    for (const w of this.list)
      if (w.state === 'waiting' && w.file.size >= size)
        this.change(w.id, { state: 'failed', error });
    if (this.told || !this.watcher) return;
    this.told = true;
    this.watcher(error);
  }

  private async send(u: Upload) {
    const form = new FormData();
    form.set('file', u.file);
    const stop = new AbortController();
    this.stops.set(u.id, stop);
    this.change(u.id, { state: 'sending' });
    try {
      const saved = await apiUpload<Stored>(
        u.replaces ? `${this.api}/${u.replaces}/versions` : this.api,
        form,
        {
          signal: stop.signal,
          onProgress: (sent) => this.change(u.id, { sent, state: sent < 1 ? 'sending' : 'saving' }),
        },
      );
      this.change(u.id, { state: 'done', asset: toAsset(saved) });
    } catch (error) {
      if (stop.signal.aborted) return;
      this.change(u.id, { state: 'failed', error });
      if (error instanceof ApiError && error.status === 402) this.full(error, u.file.size);
    } finally {
      this.stops.delete(u.id);
      this.next();
    }
  }
}

const running = new Map<string, Uploads>();
const NONE: Upload[] = [];

export function useUploads(api: string): { list: Upload[]; uploads: Uploads } {
  const uploads = useMemo(() => {
    // One list for the whole visit. On the server every request has its own
    const known = running.get(api) ?? new Uploads(api);
    if (typeof window !== 'undefined') running.set(api, known);
    return known;
  }, [api]);
  return { uploads, list: useSyncExternalStore(uploads.subscribe, uploads.get, () => NONE) };
}

/**
 * Why a file was not taken. The server says in Japanese only what is wrong inside a file, so the other languages have
 * one text for all of it.
 */
export function useReason() {
  const t = useT();
  const locale = useLocale();
  return (e: unknown) => {
    if (!(e instanceof ApiError)) return t('common.unexpectedError');
    return e.code === 'bad_request' && locale !== 'ja'
      ? t('content.assets.upload.unusable')
      : e.message;
  };
}
