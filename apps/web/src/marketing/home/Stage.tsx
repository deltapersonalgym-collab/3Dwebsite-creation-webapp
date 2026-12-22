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
import type { Stills } from '@/site-renderer/scene/stills';
import { SceneWatchContext } from '@/site-renderer/scene/watch';
import type * as Studio from './Editor';
import type { TurnTool } from './turn-tool';
import { eased, overPage, pageIn, stepBack, type Rect, type Size, type View } from './zoom';

/** The studio needs a mouse and room for its panels. home.css asks the same. */
const ROOMY = '(min-width: 1024px) and (min-height: 560px) and (hover: hover) and (pointer: fine)';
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
  };
  links: { signup: string; try: string };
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

/**
 * The first view of the front page. On computers it is the page on the canvas of the studio: scrolling
 * steps back from it until the whole studio stands around it, ready to be used. Everywhere else it is
 * the view alone, with its 3D.
 */
export function Stage(props: StageProps) {
  const { lang, document: site, stills, object, words, links, texts, next, children } = props;
  const section = useRef<HTMLElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const studio = useRef<HTMLDivElement>(null);
  const tool = useRef<TurnTool | null>(null);
  const handle = useRef<Studio.DemoHandle | null>(null);
  const [mode, setMode] = useState<'studio' | 'view' | null>(null);
  const [loaded, setLoaded] = useState<{ part: typeof Studio; texts: Messages } | null>(null);
  const [screen, setScreen] = useState<Size | null>(null);
  const [live, setLive] = useState(false);
  const [active, setActive] = useState(false);

  useEffect(() => {
    const room = window.matchMedia(ROOMY);
    const saves = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    const decide = () => setMode(room.matches && !saves ? 'studio' : 'view');
    decide();
    room.addEventListener('change', decide);
    return () => room.removeEventListener('change', decide);
  }, []);

  /* ---- the solid: turned by hand on both kinds of screens ---- */

  const played = useRef(false);
  const attach = useCallback(
    async (engine: SceneEngine | null) => {
      if (engine && tool.current?.engine === engine) return;
      tool.current?.dispose();
      tool.current = null;
      const area = first.current?.querySelector<HTMLElement>('.site-scene__stage');
      if (!engine || !area) return;
      const { TurnTool } = await import('./turn-tool');
      if (tool.current || !area.isConnected) return;
      const done = (rotation: [number, number, number]) => {
        if (!handle.current || !part.current) return false;
        part.current.saveTurn(handle.current, object, rotation);
        return true;
      };
      const turns = (tool.current = new TurnTool(engine, { area, id: object, done }));
      if (played.current) return;
      played.current = true;
      if (!window.matchMedia(CALM).matches) turns.play();
    },
    [object],
  );
  const part = useRef<typeof Studio | null>(null);
  const watch = useMemo(
    () => ({
      hold: mode !== 'view',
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
      ([module, messages]) => {
        if (gone) return;
        if (!messages) return setMode('view');
        part.current = module;
        setLoaded({ part: module, texts: messages });
      },
      () => !gone && setMode('view'),
    );
    return () => {
      gone = true;
      handle.current = null;
      part.current = null;
      setLoaded(null);
      setLive(false);
      setActive(false);
    };
  }, [mode, texts]);

  const again = useRef(() => {});
  const ready = useCallback(
    (now: Studio.DemoHandle) => {
      handle.current = now;
      now.onLayout(() => again.current());
      setLive(true);
      void attach(now.engine());
    },
    [attach],
  );

  /* ---- the way back ---- */

  const isLive = useRef(live);
  isLive.current = live;
  useLayoutEffect(() => {
    const [root, view, box] = [section.current, first.current, studio.current];
    if (mode !== 'studio' || !root || !view || !box) return;
    const calm = window.matchMedia(CALM);
    let place: Rect = { x: 0, y: 0, width: 0, height: 0 };
    let size = windowSize();
    let shown = -1;
    let frame = 0;
    let last = 0;
    let open = false;

    const measure = () => {
      size = windowSize();
      place = {
        x: box.offsetLeft,
        y: box.offsetTop,
        width: box.offsetWidth,
        height: box.offsetHeight,
      };
      setScreen((was) =>
        was?.width === size.width && was.height === size.height ? was : { ...size },
      );
    };
    const target = () => {
      const way = -root.getBoundingClientRect().top / (size.height * TRAVEL);
      const t = Math.min(1, Math.max(0, way));
      return calm.matches ? Math.round(t) : t;
    };
    const draw = (t: number) => {
      shown = t;
      const way = eased(t);
      const page = (isLive.current && handle.current?.frameBox()) || pageIn(place, size);
      const back = stepBack(place, page, size, way);
      box.style.transform = way >= 1 ? '' : css(back);
      view.style.transform = way <= 0 ? '' : css(overPage(place, page, size, back));
      root.dataset.at = way <= 0 ? 'first' : way >= 1 ? 'open' : 'between';
      root.style.setProperty('--way', String(way));
      tool.current?.repaint();
      const opens = isLive.current && (open ? t > CLOSES : t >= 1);
      if (opens !== open) setActive((open = opens));
    };
    const step = (now: number) => {
      frame = 0;
      const to = target();
      const since = Math.min(64, Math.max(0, now - last));
      last = now;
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
      draw(shown);
      go();
    };
    again.current = () => draw(shown);

    measure();
    draw(target());
    window.addEventListener('scroll', go, { passive: true });
    window.addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', go);
      window.removeEventListener('resize', resize);
      again.current = () => {};
      box.style.transform = view.style.transform = '';
      delete root.dataset.at;
    };
  }, [mode]);
  // The real studio takes the place of its outline where it stands
  useLayoutEffect(() => {
    if (live) again.current();
  }, [live]);

  // The rings belong to whoever is in charge
  useEffect(() => {
    const [turns, now] = [tool.current, handle.current];
    if (!now) return;
    if (active) {
      now.select({ kind: 'object', objectId: object });
      const off = setTimeout(() => {
        if (tool.current) tool.current.enabled = false;
      }, 60);
      return () => clearTimeout(off);
    }
    void attach(now.engine());
    if (turns) turns.enabled = true;
  }, [active, object, attach]);

  const toStudio = () => {
    const root = section.current;
    if (!root) return;
    const top = window.scrollY + root.getBoundingClientRect().top + window.innerHeight * TRAVEL;
    window.scrollTo({
      top: Math.ceil(top) + 1,
      behavior: window.matchMedia(CALM).matches ? 'auto' : 'smooth',
    });
  };
  const follow = (e: MouseEvent) => {
    const link = (e.target as Element).closest('a');
    const plain = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
    if (mode !== 'studio' || !plain || link?.getAttribute('href') !== links.try) return;
    e.preventDefault();
    toStudio();
  };

  return (
    <section
      ref={section}
      className="home-stage"
      data-mode={mode ?? undefined}
      data-live={live ? '' : undefined}
    >
      <div className="home-stage__pin">
        <div ref={first} className="home-stage__first" onClick={follow}>
          <SceneWatchContext value={watch}>{children}</SceneWatchContext>
        </div>
        <a className="mk-skip" href={next}>
          {words.skipEditor}
        </a>
        <div
          ref={studio}
          className="home-stage__studio"
          role="region"
          aria-label={words.editor}
          aria-busy={mode === 'studio' && !live ? true : undefined}
        >
          <div className="home-ghost" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
          {loaded && screen && (
            <loaded.part.Editor
              lang={lang}
              document={site}
              stills={stills}
              texts={loaded.texts}
              screen={screen}
              active={active}
              onReady={ready}
            />
          )}
        </div>
        <div className="home-stage__end" onFocus={toStudio}>
          <p>
            <strong>{live ? words.caption : words.loading}</strong>
            {live && <span>{words.captionText}</span>}
          </p>
          <a className="mk-button mk-button--main" href={links.signup}>
            {words.keep}
          </a>
        </div>
      </div>
    </section>
  );
}
