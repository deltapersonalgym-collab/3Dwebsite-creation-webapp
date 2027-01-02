'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { useT } from '@/i18n/client';
import { useDoc, useStudio } from './context';
import { heldBack, unsaved } from './held';

/** Saving usually takes less. Only after that somebody has to know what they are waiting for. */
const PATIENCE_MS = 1200;

/** The part of the browser's Navigation API that is used here. TypeScript does not know it yet. */
interface Traversal extends Event {
  navigationType: 'push' | 'replace' | 'reload' | 'traverse';
  destination: { key: string };
}
interface BrowserHistory extends EventTarget {
  traverseTo(key: string): Record<'committed' | 'finished', Promise<unknown>>;
}
/**
 * The history, if a step in it can be held up. In WebKit (Safari, and every browser on iOS) the page
 * stays when a step back is cancelled, but its place in the history has moved already: the next Back
 * skips a page, and `traverseTo` leads to a wrong one or fails. Nothing tells this apart but the
 * vendor. There Back leads away at once, and the changes go on being saved (open-stores.ts).
 */
export const browserHistory = () =>
  navigator.vendor.startsWith('Apple')
    ? undefined
    : (window as { navigation?: BrowserHistory }).navigation;

/** A link that takes this window away from the studio. Those of the site on the canvas do not. */
const leadsAway = (a: HTMLAnchorElement) =>
  /^https?:$/.test(a.protocol) &&
  (!a.target || a.target === '_self') &&
  !a.hasAttribute('download') &&
  !a.closest('.site-root') &&
  (a.pathname !== window.location.pathname || a.search !== window.location.search);

/**
 * Stands at the door of the studio. A link and the browser's Back wait until everything is saved,
 * because the next page may show or publish the site. If saving is not possible, the person decides.
 * Not every browser lets Back wait. When the window is closed, the browser asks (open-stores.ts).
 */
export function Leave() {
  const t = useT();
  const { store, finish } = useStudio();
  const { save } = useDoc().state;
  const why = useId();
  /** Where somebody wants to go while there are changes to save. */
  const [wish, setWish] = useState<{ go: () => void; refusals: number } | null>(null);
  const [asked, setAsked] = useState(false);
  const stay = useCallback(() => {
    setWish(null);
    setAsked(false);
  }, []);

  useEffect(() => {
    const hold = (go: () => void) => {
      finish();
      if (!unsaved(store)) return false;
      if (store.get().save === 'offline') store.retry();
      setWish({ go, refusals: store.refusals });
      return true;
    };
    const clicked = (e: MouseEvent) => {
      const link = e.target instanceof Element && e.target.closest('a');
      if (!(link instanceof HTMLAnchorElement) || !leadsAway(link)) return;
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const go = () => (link.isConnected ? link.click() : window.location.assign(link.href));
      if (!hold(go)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const history = browserHistory();
    const traversed = (e: Event) => {
      const { navigationType, destination } = e as Traversal;
      if (navigationType !== 'traverse' || !e.cancelable) return;
      const go = () => {
        // Somebody who goes somewhere else meanwhile is not a mistake
        const { committed, finished } = history!.traverseTo(destination.key);
        for (const p of [committed, finished]) p.catch(() => {});
      };
      if (hold(go)) e.preventDefault();
    };
    window.addEventListener('click', clicked, true);
    history?.addEventListener('navigate', traversed);
    return () => {
      window.removeEventListener('click', clicked, true);
      history?.removeEventListener('navigate', traversed);
    };
  }, [store, finish]);

  useEffect(() => {
    if (!wish) return;
    const look = () => {
      const now = store.get().save;
      if (now === 'saving') return;
      if (now !== 'saved' || heldBack(store).length) return setAsked(true);
      stay();
      // What the server refused was taken back, and a message says why. Then it is not time to go
      if (store.refusals === wish.refusals) wish.go();
    };
    const patience = setTimeout(() => setAsked(true), PATIENCE_MS);
    const deaf = store.subscribe(look);
    look();
    return () => {
      clearTimeout(patience);
      deaf();
    };
  }, [wish, store, stay]);

  const held = heldBack(store).length > 0;
  if (!wish || !asked || (save === 'saved' && !held)) return null;
  return (
    <Dialog
      title={t('canvas.leave.title', { count: unsaved(store) })}
      describedBy={why}
      onClose={stay}
    >
      <div className="adm-stack">
        <p id={why} className="adm-dialog__text">
          {t(`canvas.leave.${held || save === 'saved' ? 'tooLong' : save}`)}
        </p>
        <div className="adm-actions">
          <button type="button" className="adm-btn adm-btn--primary" data-autofocus onClick={stay}>
            {t('canvas.view.stop')}
          </button>
          <button
            type="button"
            className="adm-btn"
            onClick={() => {
              stay();
              store.discard();
              wish.go();
            }}
          >
            {t('canvas.leave.go')}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
