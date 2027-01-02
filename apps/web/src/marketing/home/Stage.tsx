'use client';

import type { SiteDocument } from '@mirai/site-schema';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import type { UiLocale } from '@/i18n/locales';
import type { Messages } from '@/i18n/messages';
import type { SceneEngine } from '@/site-renderer/scene/engine';
import { startsByItself } from '@/site-renderer/scene/graphics';
import type { Stills } from '@/site-renderer/scene/stills';
import { SceneWatchContext } from '@/site-renderer/scene/watch';
import type * as Studio from './Editor';
import type { Turned, TurnTool } from './turn-tool';
import { HomeBrief, type HomeBriefProps } from './HomeBrief';
import { eased, overPage, pageIn, stepBack, type Rect, type Size, type View } from './zoom';

/**
 * The studio needs a mouse and room for its panels, and its page has the arrangement of a wide window: only
 * from there can the first view step back to it. home.css asks the same.
 */
const ROOMY =
  '(min-width: 1024px) and (min-height: 560px) and (orientation: landscape) and (hover: hover) and (pointer: fine) and (scripting: enabled)';
const CALM = '(prefers-reduced-motion: reduce)';
/** Heights of the window that the way back takes. After it the studio stays for a moment (home.css). */
const TRAVEL = 1.2;
/** Below this share of the way an open studio closes again. */
const CLOSES = 0.97;
/** Milliseconds in which the picture catches up with most of a step of the wheel. */
const LAG = 80;

export interface StageProps {
  lang: UiLocale;
  document: SiteDocument;
  stills: Stills;
  /** The solid that can be turned. */
  object: string;
  words: {
    editor: string;
    loading: string;
    caption: string;
    captionText: string;
    keep: string;
    skipEditor: string;
    openEditor: string;
  };
  /** Where the buttons of the first view lead, by the page they name. */
  leads: Record<string, string>;
  /** Of these, the one that opens the studio. */
  studioAt: string;
  /** Where somebody goes on with what they have made. */
  goOn: string;
  /** The product has AI. */
  ai: boolean;
  /** The field where a site is asked for, in place of the buttons of the first view. */
  brief: Omit<HomeBriefProps, 'editor'> | null;
  signedIn: boolean;
  /** Texts of the studio's interface. They are fetched only where the studio opens. */
  texts: string;
  /** What follows the stage. */
  next: string;
  /** The first view, drawn by the renderer of the published sites. */
  children: ReactNode;
}

const css = ({ scale, x, y }: View) => `translate(${x}px, ${y}px) scale(${scale})`;
const windowSize = (): Size => ({
  width: document.documentElement.clientWidth,
  height: window.innerHeight,
});
/** How far down the page has to be for the studio to stand open. */
const openAt = (stage: HTMLElement) =>
  Math.ceil(window.scrollY + stage.getBoundingClientRect().top + window.innerHeight * TRAVEL) + 1;
/** Beside the text and the buttons of the first view everything belongs to the solid. */
const free = (on: Element) => !!on.closest('.site-scene__stage');

/**
 * The first view of the front page. On computers it is the page on the canvas of the studio: scrolling
 * steps back from it until the whole studio stands around it, ready to be used. Everywhere else, also
 * on computers without a graphics chip, it is the view alone.
 */
export function Stage(props: StageProps) {
  const { lang, document: site, stills, object, words, texts, children } = props;
  const section = useRef<HTMLElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const studio = useRef<HTMLDivElement>(null);
  const tool = useRef<TurnTool | null>(null);
  const [mode, setMode] = useState<'studio' | 'view' | null>(null);
  const [loaded, setLoaded] = useState<{ part: typeof Studio; texts: Messages } | null>(null);
  const [handle, setHandle] = useState<Studio.DemoHandle | null>(null);
  const [screen, setScreen] = useState<Size | null>(null);
  const [active, setActive] = useState(false);
  /** The site as the visitor left it. */
  const [changed, setChanged] = useState<SiteDocument | null>(null);
  /** For what runs outside of React. */
  const now = useRef({ handle, loaded, again: () => {}, open: false });
  useLayoutEffect(() => {
    Object.assign(now.current, { handle, loaded });
  });

  /**
   * Without the studio the stage is shorter. Somebody may be reading further down by then, and most browsers keep what
   * they read in place. Safari does not, and what it moves can be a link that is just being pressed.
   */
  const reading = useRef<{ part: Element; at: number } | null>(null);
  const { next } = props;
  const turnTo = useCallback(
    (to: 'studio' | 'view') => {
      const part = CSS.supports('overflow-anchor', 'auto') ? null : document.querySelector(next);
      reading.current = part && { part, at: part.getBoundingClientRect().top };
      setMode(to);
    },
    [next],
  );
  useLayoutEffect(() => {
    const { part, at } = reading.current ?? {};
    reading.current = null;
    if (!part || at === undefined || at >= window.innerHeight) return;
    window.scrollBy({ top: part.getBoundingClientRect().top - at, behavior: 'instant' });
  }, [mode]);

  useEffect(() => {
    const room = window.matchMedia(ROOMY);
    const decide = () => turnTo(room.matches && startsByItself() ? 'studio' : 'view');
    decide();
    room.addEventListener('change', decide);
    return () => room.removeEventListener('change', decide);
  }, [turnTo]);

  /* ---- the solid: turned by hand on both kinds of screens ---- */

  /** The one movement that nobody asked for. `over` ends with it, or where it is left out. */
  const [opening] = useState(() => {
    let end = () => {};
    const over = new Promise<void>((ok) => (end = ok));
    return { over, end, begun: false };
  });
  const attach = useCallback(
    async (engine: SceneEngine | null) => {
      if (engine && tool.current?.engine === engine) return;
      tool.current?.dispose();
      tool.current = null;
      if (!engine) return;
      const { TurnTool } = await import('./turn-tool');
      const area = first.current;
      if (tool.current || !area) return;
      const done = (rotation: Turned) => {
        const { handle, loaded } = now.current;
        if (!handle || !loaded) return false;
        loaded.part.saveTurn(handle, object, rotation);
        return true;
      };
      const turns = (tool.current = new TurnTool(engine, { area, free, id: object, done }));
      if (now.current.open) {
        // Somebody was in the studio before the 3D had come
        turns.enabled = false;
        opening.end();
      } else if (!opening.begun) {
        opening.begun = true;
        void (window.matchMedia(CALM).matches ? Promise.resolve() : turns.play()).then(opening.end);
      }
    },
    [object, opening],
  );
  const watch = useMemo(
    () => ({
      hold: mode !== 'view',
      offer: true,
      onEngine: (engine: SceneEngine | null) => void attach(engine),
    }),
    [mode, attach],
  );
  useEffect(
    () => () => {
      tool.current?.dispose();
      tool.current = null;
    },
    [mode],
  );

  /* ---- the studio: loaded as soon as there is room for it ---- */

  useEffect(() => {
    if (mode !== 'studio') return;
    let gone = false;
    const words = fetch(texts).then((r) => (r.ok ? (r.json() as Promise<Messages>) : null));
    Promise.all([import('./Editor'), words]).then(
      ([part, messages]) => {
        if (gone) return;
        if (messages) setLoaded({ part, texts: messages });
        else turnTo('view');
      },
      () => !gone && turnTo('view'),
    );
    return () => {
      gone = true;
      setLoaded(null);
      setHandle(null);
      setActive(false);
      setChanged(null);
    };
  }, [mode, texts, turnTo]);
  useEffect(() => {
    if (!handle) return;
    void attach(handle.engine());
    return handle.onLayout(() => now.current.again());
  }, [handle, attach]);

  /* ---- the way back ---- */

  useLayoutEffect(() => {
    const [root, view, box] = [section.current, first.current, studio.current];
    if (mode !== 'studio' || !root || !view || !box) return;
    const state = now.current;
    const calm = window.matchMedia(CALM);
    let place: Rect = { x: 0, y: 0, width: 0, height: 0 };
    let size = windowSize();
    let shown = -1;
    let frame = 0;
    let last = 0;

    const measure = () => {
      size = windowSize();
      place = {
        x: box.offsetLeft,
        y: box.offsetTop,
        width: box.offsetWidth,
        height: box.offsetHeight,
      };
      setScreen((s) => (s?.width === size.width && s.height === size.height ? s : { ...size }));
    };
    const target = () => {
      const way = -root.getBoundingClientRect().top / (size.height * TRAVEL);
      const t = Math.min(1, Math.max(0, way));
      return calm.matches ? Math.round(t) : t;
    };
    const draw = (t: number) => {
      shown = t;
      const way = eased(t);
      const page = state.handle?.frameBox() ?? pageIn(place, size);
      const back = stepBack(place, page, size, way);
      box.style.transform = way >= 1 ? '' : css(back);
      view.style.transform = way <= 0 ? '' : css(overPage(place, page, size, back));
      root.dataset.at = way <= 0 ? 'first' : way >= 1 ? 'open' : 'between';
      root.style.setProperty('--way', way.toFixed(4));
      tool.current?.repaint();
      const opens = !!state.handle && (state.open ? t > CLOSES : t >= 1);
      if (opens === state.open) return;
      state.open = opens;
      if (!opens) {
        // What the visitor has made stays. Where they were in the studio does not
        const { doc } = state.handle!.store.get();
        setChanged(doc === site ? null : doc);
        void state.handle!.settle().then(() => attach(state.handle?.engine() ?? null));
        if (tool.current) tool.current.enabled = true;
      }
      setActive(opens);
    };
    const step = (at: number) => {
      frame = 0;
      const to = target();
      const since = Math.min(64, Math.max(0, at - last));
      last = at;
      let t = shown < 0 || calm.matches ? to : shown + (to - shown) * (1 - Math.exp(-since / LAG));
      if (Math.abs(to - t) < 0.0005) t = to;
      if (t !== shown) draw(t);
      if (t !== to) frame = requestAnimationFrame(step);
    };
    const go = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    const resize = () => {
      measure();
      // In a higher window the way is longer. Not every browser moves the page along, and the studio
      // would close under the hands of its visitor
      if (state.open && target() < 1) window.scrollTo({ top: openAt(root), behavior: 'instant' });
      draw(shown);
      go();
    };
    state.again = () => draw(shown);

    measure();
    draw(target());
    window.addEventListener('scroll', go, { passive: true });
    window.addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', go);
      window.removeEventListener('resize', resize);
      state.again = () => {};
      state.open = false;
      box.style.transform = view.style.transform = '';
      delete root.dataset.at;
    };
  }, [mode, site, attach]);
  // The real studio takes the place of its outline where that stands
  useLayoutEffect(() => {
    if (handle) now.current.again();
  }, [handle]);

  // The rings go over to the studio, once the solid has come to rest. Whoever has begun to work there by then keeps what
  // they have selected
  useEffect(() => {
    const box = studio.current;
    if (!active || !handle || !box) return;
    const waiting = new AbortController();
    const { signal } = waiting;
    const letGo = () => {
      waiting.abort();
      if (tool.current) tool.current.enabled = false;
    };
    // The last two are all that comes from a screen reader and from dictation
    for (const begins of ['pointerdown', 'keydown', 'click', 'input'])
      box.addEventListener(begins, letGo, { capture: true, signal });
    void opening.over.then(async () => {
      if (signal.aborted) return;
      handle.select({ kind: 'object', objectId: object });
      handle.setMode('turn');
      // The studio needs a moment to draw its own. For that long they lie on each other
      await new Promise((ok) => setTimeout(ok, 500));
      if (!signal.aborted) letGo();
    });
    return () => waiting.abort();
  }, [active, handle, object, opening]);

  /** Whoever comes with the keyboard goes on from inside the studio. */
  const byKeyboard = useRef(false);
  useEffect(() => {
    if (active && byKeyboard.current) studio.current?.focus({ preventScroll: true });
    byKeyboard.current = false;
  }, [active]);

  const toStudio = () => {
    const root = section.current;
    if (!root) return;
    window.scrollTo({
      top: openAt(root),
      behavior: window.matchMedia(CALM).matches ? 'instant' : 'smooth',
    });
  };
  const plain = (e: MouseEvent) =>
    e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
  const follow = (e: MouseEvent) => {
    const link = (e.target as Element).closest('a');
    if (mode !== 'studio' || !plain(e) || link?.getAttribute('href') !== props.studioAt) return;
    e.preventDefault();
    byKeyboard.current = e.detail === 0;
    toStudio();
  };
  const [leaving, setLeaving] = useState(false);
  const goOn = async (e: MouseEvent) => {
    if (!handle || !plain(e)) return;
    e.preventDefault();
    if (leaving) return;
    setLeaving(true);
    // Where the browser stores nothing, the account begins empty
    await handle.keep().catch(() => false);
    window.location.assign(props.goOn);
    setLeaving(false);
  };

  const Part = loaded?.part;
  return (
    <section
      ref={section}
      className="home-stage"
      data-mode={mode ?? undefined}
      data-live={handle ? '' : undefined}
      data-brief={props.brief ? '' : undefined}
    >
      <div className="home-stage__pin">
        <div
          ref={first}
          className="home-stage__first"
          data-changed={changed ? '' : undefined}
          data-body-font={(changed ?? site).theme.typography.bodyFont}
          onClick={follow}
        >
          <SceneWatchContext value={watch}>
            {Part && handle && changed ? (
              <Part.ChangedView
                handle={handle}
                document={changed}
                lang={lang}
                leads={props.leads}
                signedIn={props.signedIn}
              />
            ) : (
              children
            )}
          </SceneWatchContext>
          {props.brief && (
            <HomeBrief
              {...props.brief}
              editor={{ href: props.studioAt, label: words.openEditor }}
            />
          )}
        </div>
        <a className="mk-skip" href={props.next}>
          {words.skipEditor}
        </a>
        <div
          ref={studio}
          className="home-stage__studio"
          role="region"
          tabIndex={-1}
          aria-label={words.editor}
          aria-busy={mode === 'studio' && !handle ? true : undefined}
        >
          <div className="home-ghost" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
          {Part && screen && (
            <Part.Editor
              lang={lang}
              document={site}
              stills={stills}
              texts={loaded.texts}
              screen={screen}
              active={active}
              ai={props.ai}
              signedIn={props.signedIn}
              onReady={setHandle}
            />
          )}
        </div>
        <div className="home-stage__end" onFocus={toStudio}>
          <p>
            <strong>{handle ? words.caption : words.loading}</strong>
            {handle && <span>{words.captionText}</span>}
          </p>
          <a className="mk-button mk-button--main" href={props.goOn} onClick={goOn}>
            {words.keep}
          </a>
        </div>
      </div>
    </section>
  );
}
