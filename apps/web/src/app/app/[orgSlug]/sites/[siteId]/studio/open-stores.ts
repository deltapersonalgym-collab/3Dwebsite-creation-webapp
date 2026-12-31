import type { DraftPayload } from '../studio-types';
import { unsaved } from './held';
import { EditorStore, type EditorApi } from './store';

/**
 * The editing state of every site this window has opened. It outlives the studio's screen.
 *
 * Someone who goes to the publishing page and comes back goes on where they were, with the steps to
 * undo and with whatever could not be saved yet. It also matters for the browser's Back: the router
 * shows a page as it was first loaded, with a draft from before the changes of that visit.
 */
const stores = new Map<string, EditorStore>();

export function openStore(site: string, api: EditorApi, draft: DraftPayload): EditorStore {
  // On the server every request stands for itself
  if (typeof window === 'undefined') return new EditorStore(api, draft);
  const known = stores.get(site);
  if (known) {
    known.meet(draft);
    return known;
  }
  if (!stores.size) watch();
  const store = new EditorStore(api, draft);
  stores.set(site, store);
  return store;
}

function watch() {
  // Waiting changes go out as soon as there is a connection again
  const again = () => {
    if (document.visibilityState !== 'visible') return;
    for (const s of stores.values()) if (s.get().save === 'offline') s.retry();
  };
  window.addEventListener('online', again);
  document.addEventListener('visibilitychange', again);
  // Until then closing the window would lose them, also when their studio is not open any more
  window.addEventListener('beforeunload', (e) => {
    if ([...stores.values()].some(unsaved)) e.preventDefault();
  });
}
