import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyOps,
  createStarterDocument,
  translationStates,
  type EditOp,
} from '@mirai/site-schema';
import { ApiError } from '@/lib/api-client';
import type { DraftPayload } from '../studio-types';
import { placeOf, typeTranslation } from './held';
import type { EditorApi } from './store';

const document0 = createStarterDocument({ name: 'Test' });
const draft: DraftPayload = {
  site: { id: 's', name: 's' },
  revision: { id: 'rev1', number: 1 },
  document: document0,
  migratedFrom: null,
};
const home = document0.pages[0]!;
const rename: EditOp[] = [{ op: 'update_page', pageId: home.id, changes: { title: 'New' } }];

/** A server that answers only while there is a connection. */
let online: boolean;
const api: EditorApi = {
  async edit() {
    if (!online) throw new ApiError(0, 'network', 'offline', null);
    const document = structuredClone(document0);
    document.pages[0]!.title = 'New';
    return { revision: { id: 'rev2', number: 2 }, document, changes: [], changed: true };
  },
  undo: () => Promise.reject(new Error('unused')),
  restore: () => Promise.reject(new Error('unused')),
  draft: () => Promise.reject(new Error('unused')),
  revisions: async () => [],
  document: () => Promise.reject(new Error('unused')),
};
const settle = () => vi.advanceTimersByTimeAsync(0);

let tab: EventTarget;
let page: EventTarget & { visibilityState: string };
let openStore: typeof import('./open-stores').openStore;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  online = true;
  tab = new EventTarget();
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('window', tab);
  vi.stubGlobal('document', page);
  ({ openStore } = await import('./open-stores'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
/** Whether the browser asks before the window is closed. */
const asks = () => {
  const e = new Event('beforeunload', { cancelable: true });
  tab.dispatchEvent(e);
  return e.defaultPrevented;
};

describe('the editing state of a window', () => {
  it('is the same one when a site is opened again', async () => {
    const store = openStore('a', api, draft);
    store.commit(rename);
    await settle();
    // The page comes with the draft of the first visit
    expect(openStore('a', api, draft)).toBe(store);
    expect(store.get().doc.pages[0]!.title).toBe('New');
    expect(openStore('b', api, draft)).not.toBe(store);
  });

  it('is never shared on the server', () => {
    vi.stubGlobal('window', undefined);
    expect(openStore('a', api, draft)).not.toBe(openStore('a', api, draft));
  });

  it('asks before the window is closed while something waits, for every site', async () => {
    const a = openStore('a', api, draft);
    openStore('b', api, draft);
    expect(asks()).toBe(false);
    online = false;
    a.commit(rename);
    await settle();
    expect(asks()).toBe(true);
    online = true;
    a.retry();
    await settle();
    expect(asks()).toBe(false);
  });

  it('asks as well while a text is too long to be saved', () => {
    const { document } = applyOps(document0, [
      { op: 'update_meta', changes: { languages: [{ lang: 'en', publish: false }] } },
    ]);
    const store = openStore('a', api, { ...draft, document });
    const title = translationStates(document, 'en').find((x) => x.key === `page:${home.id}.title`)!;
    typeTranslation(store, 'en', title, 'x'.repeat(201), undefined);
    store.finish();
    expect(store.waiting).toBe(0);
    expect(asks()).toBe(true);
    store.release(placeOf('en', title.key));
    expect(asks()).toBe(false);
  });

  it('sends what waits as soon as the connection is back or the tab is looked at', async () => {
    for (const come of [
      () => tab.dispatchEvent(new Event('online')),
      () => page.dispatchEvent(new Event('visibilitychange')),
    ]) {
      const store = openStore(String(come), api, draft);
      online = false;
      store.commit(rename);
      await settle();
      expect(store.get().save).toBe('offline');
      online = true;
      page.visibilityState = 'hidden';
      come();
      await settle();
      expect(store.get().save).toBe('offline');
      page.visibilityState = 'visible';
      come();
      await settle();
      expect(store.get().save).toBe('saved');
    }
  });
});
