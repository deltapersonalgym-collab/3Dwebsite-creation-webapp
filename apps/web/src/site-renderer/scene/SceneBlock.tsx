'use client';

import type { Scene } from '@mirai/site-schema';
import {
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { SITE_STRINGS, type SceneStrings } from '../strings';
import { askAhead } from './ahead';
import type { Shifts } from './compose';
import type {
  EngineCallbacks,
  EngineInfo,
  EngineSettings,
  HotspotPosition,
  SceneEngine,
} from './engine';
import { askFor3d, graphics, reloadedFor3d, startsByItself } from './graphics';
import { Poster } from './Poster';
import { stillSpots, type Stills } from './stills';
import { SceneWatchContext } from './watch';

/**
 * How the 3D sits on the page.
 *   block     a box of its own, above, beside or after the text
 *   backdrop  behind the first section
 *   story     stays in place behind the sections while they scroll
 */
export type SceneLayout = 'block' | 'backdrop' | 'story';

export interface SceneBlockProps {
  scene: Scene;
  modelUrl: string | null;
  /** Delivery URLs of what the objects use, by assetKey(). */
  assets?: Record<string, string>;
  posterUrl: string | null;
  /** 代替画像の幅違いの版（公開版だけ）と表示幅の目安 */
  posterSrcSet?: string | null;
  posterSizes?: string;
  /** Pictures of the scene itself, for scenes without a chosen image. */
  stills?: Stills | null;
  /** The page is drawn at another width than the browser window has (studio). */
  scaled?: boolean;
  /** The page fills the window, and one taller than wide shows the arrangement of phones. */
  upright?: boolean;
  /** The picture can wait until it comes near the window. */
  lazy?: boolean;
  /** 素材なし（仮の形）または汎用素材のとき「イメージ」を表示する */
  illustrative: boolean;
  hotspotHrefs: Record<string, string>;
  colors: EngineSettings['colors'];
  /** 管理画面のプレビュー（読み込み失敗を編集者に知らせる） */
  preview: boolean;
  /** サイトの言語の文言（省略時は日本語） */
  strings?: SceneStrings;
  layout?: SceneLayout;
  /** Where the subject goes when the document leaves it open. */
  shifts?: Shifts;
  /** Studio only: hands over the engine, so that handles can sit on the real objects. */
  onEngine?: (engine: SceneEngine | null, goTo: (step: number) => void) => void;
  /** Studio only: tells which step of a story is on screen. */
  onStep?: (step: number) => void;
  /**
   * Published pages only: loads the page anew. Browsers keep a module that failed to load as failed
   * until then. The scripts of voxigon's own pages can be asked for again in place.
   */
  reload?: () => void;
  /** Studio only: someone works on the scene. Nothing moves by itself, and drags are theirs. */
  still?: boolean;
}

type State = 'idle' | 'loading' | 'ready' | 'fallback';

/**
 * ページ幅640px以下をスマホの構図とする。CSS の `@container site` と同じく `.site-root` の幅で判定するので、
 * 管理画面の縮小プレビュー（幅390px／1280pxで描画して縮小）と実機で同じ構図になる。
 * 3D枠自身の幅では判定しない（PCの横並び配置で枠が狭くても、PCの構図のままにする）。
 */
const NARROW_MAX = 640;
/** The query of site.css and Poster.tsx for pages with `upright`. */
const UPRIGHT = '(orientation: portrait)';

/**
 * The page has loaded and the browser has a moment. With a picture in place there is no hurry: text
 * and buttons come first, and the 3D takes over from the picture.
 */
function settled(): Promise<void> {
  return new Promise((ok) => {
    const idle = () =>
      'requestIdleCallback' in window
        ? window.requestIdleCallback(() => ok(), { timeout: 800 })
        : setTimeout(ok, 200);
    if (document.readyState === 'complete') idle();
    else window.addEventListener('load', idle, { once: true });
  });
}

/** What had the keyboard has been taken out of the page, and the reader is nowhere else by now. */
const keyboardIsFree = () => document.activeElement === document.body;

/**
 * Nearest ancestor that scrolls (the studio's canvas), or null when the window does. The canvas says
 * so itself: inside another page it does not scroll all the time.
 */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement)
    if (p.hasAttribute('data-scroller') || /(auto|scroll)/.test(getComputedStyle(p).overflowY))
      return p;
  return null;
}

/**
 * Where the reader is in a story: 0 when the first mark is at the middle of the view, 1 at the
 * second, and the fraction in between while scrolling from one to the next.
 */
function progressOf(marks: Element[], view: { top: number; height: number }): number {
  const middle = view.top + view.height / 2;
  const at = marks.map((m) => {
    const r = m.getBoundingClientRect();
    return r.top + r.height / 2 - middle;
  });
  if (at[0]! >= 0) return 0;
  for (let i = 1; i < at.length; i++)
    if (at[i]! >= 0) return i - at[i]! / Math.max(1, at[i]! - at[i - 1]!);
  return at.length - 1;
}

/**
 * 3D演出の枠。HTML（代替画像・説明・操作ボタン・注目点のリンク）を先に出し、
 * 画面に入ってから three.js を読み込む。WebGL がない・スマホで静止画指定・読込失敗のときは代替画像のまま。
 */
export function SceneBlock(props: SceneBlockProps) {
  const { layout = 'block', still = false, upright = false } = props;
  const watch = useContext(SceneWatchContext);
  const scene = watch?.scene ? { ...props.scene, ...watch.scene } : props.scene;
  const assets = watch?.assets ? { ...props.assets, ...watch.assets } : props.assets;
  const held = !!watch?.hold;
  const S = props.strings ?? SITE_STRINGS.ja.scene;
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const roomy = !!(props.shifts?.rooms.wide || props.shifts?.rooms.phone);
  const stepsRef = useRef<HTMLOListElement>(null);
  const engineRef = useRef<SceneEngine | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [paused, setPaused] = useState(false);
  /** The picture stays until somebody asks for the 3D, on devices that are slow with it. */
  const [waiting, setWaiting] = useState(false);
  const [asked, setAsked] = useState(false);
  /** Counts the starts that somebody asked for. */
  const [starts, setStarts] = useState(0);
  /** 注目点にポインターまたはフォーカスがある間は周回を止める（動く的を追わずに選べるように） */
  const [hold, setHold] = useState(false);
  const [near, setNear] = useState(false);
  const [state, setState] = useState<State>('idle');
  const [reason, setReason] = useState<string | null>(null);
  const [info, setInfo] = useState<EngineInfo | null>(null);
  const [modelError, setModelError] = useState(false);
  const [step, setStep] = useState(0);
  const [hotspots, setHotspots] = useState<HotspotPosition[]>([]);
  const drag = useRef<{ x: number; y: number; id: number; at: number; vx: number; vy: number }>(
    null,
  );

  // With files of the reader's own in the scene no picture shows it any more
  const pictured = (!!props.posterUrl || !!props.stills) && !watch?.assets;
  /** Where people work on the 3D, or have nothing else to look at, it starts at once. */
  const urgent = !!props.onEngine || !pictured;
  const posterOnly = narrow && scene.display.mobile === 'poster';
  const motion = !still && !reduced && !paused && !hold && !(narrow && scene.mobile?.disableMotion);
  const objects = (scene.objects ?? []).filter((o) => !o.hidden);
  const hasMotion =
    (scene.motion.autoRotate &&
      scene.motion.rotateSpeed > 0 &&
      scene.preset !== 'scroll_explainer') ||
    !!scene.model?.animation?.autoplay ||
    objects.some(
      (o) =>
        (o.motion && o.motion.kind !== 'follow') ||
        (o.source.kind === 'model' && o.source.animation?.autoplay),
    );
  const follows = !!scene.lighting.follow || objects.some((o) => o.motion?.kind === 'follow');
  const steps = scene.preset === 'scroll_explainer' ? (scene.steps ?? []) : [];
  const listed = layout === 'block' ? steps : [];
  const spots = scene.preset === 'spatial_exhibit' ? (scene.hotspots ?? []) : [];

  const settings: EngineSettings = {
    scene,
    narrow,
    motion,
    colors: props.colors,
    modelUrl: props.modelUrl,
    assets,
    shifts: props.shifts,
    still,
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onEngine = props.onEngine ?? watch?.onEngine;
  const onEngineRef = useRef(onEngine);
  onEngineRef.current = onEngine;
  const goToRef = useRef<(step: number) => void>(() => {});
  const urgentRef = useRef(urgent);
  urgentRef.current = urgent;
  const waitingRef = useRef(waiting);
  waitingRef.current = waiting;
  useEffect(() => {
    if (urgent) setWaiting(false);
  }, [urgent]);
  // The button was pressed before the page was loaded anew
  useEffect(() => {
    if (reloadedFor3d()) setAsked(true);
  }, []);

  const fallbackByError = modelError && pictured;
  const shownState: State = fallbackByError ? 'fallback' : state;
  const interactive = shownState === 'ready';
  /** Something else stands where the 3D should be. */
  const failed =
    !posterOnly &&
    (fallbackByError ||
      (state === 'fallback' && (reason === 'error' || reason === 'context-lost')));

  /** In the window, or near it. */
  const seenRef = useRef(false);
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  // Behind the picture that stands in for it, the 3D rests as it does out of the window
  const showing = () => seenRef.current && interactiveRef.current;
  useEffect(() => {
    engineRef.current?.setVisible(showing());
  }, [interactive, state]);

  // 端末の構図（コンテナ幅）と、動きを減らす設定
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const page = root.closest<HTMLElement>('.site-root') ?? root;
    const tall = upright ? window.matchMedia(UPRIGHT) : null;
    let width = Infinity;
    const arrange = () => setNarrow(width <= NARROW_MAX || !!tall?.matches);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        if (e.target !== page) continue;
        width = e.contentRect.width;
        arrange();
      }
      engineRef.current?.resize();
    });
    tall?.addEventListener('change', arrange);
    ro.observe(page);
    if (page !== root) ro.observe(root);
    if (roomRef.current) ro.observe(roomRef.current);
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => {
      ro.disconnect();
      tall?.removeEventListener('change', arrange);
      mq.removeEventListener('change', onChange);
    };
  }, [roomy, upright]);

  // 画面に近づいたら読み込み、見えない間は描画を止める
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e) return;
        if (e.isIntersecting) {
          setNear(true);
          // Somebody asked for the 3D in another part of the page meanwhile
          if (waitingRef.current && startsByItself()) setWaiting(false);
        }
        seenRef.current = e.isIntersecting;
        engineRef.current?.setVisible(showing());
      },
      { rootMargin: '200px' },
    );
    io.observe(root);
    return () => io.disconnect();
  }, []);

  // エンジンの生成と破棄
  useEffect(() => {
    if (!near || held) {
      setState('idle');
      return;
    }
    if (posterOnly) {
      setState('fallback');
      setReason('poster');
      setAsked(false);
      return;
    }
    if (waiting) {
      setState('fallback');
      setReason('on-request');
      return;
    }
    let cancelled = false;
    const fail = (why: string) => {
      if (cancelled) return;
      setState('fallback');
      setReason(why);
      setAsked(false);
    };
    setState('loading');
    setReason(null);
    const start = async () => {
      if (!urgentRef.current) await settled();
      if (cancelled) return;
      if (graphics() === 'none') return fail('no-webgl');
      if (!urgentRef.current && !startsByItself()) return setWaiting(true);
      const early = askAhead(settingsRef.current);
      const { createEngine, breath } = await import('./engine');
      await breath();
      if (cancelled || !stageRef.current) return;
      const callbacks: EngineCallbacks = {
        onInfo: setInfo,
        onHotspots: setHotspots,
        onModelError: () => setModelError(true),
        onReady: () => {
          if (cancelled) return;
          setState('ready');
          setReason((was) => (was === 'context-lost' ? 'restored' : null));
        },
        onLost: () => fail('context-lost'),
      };
      const engine = createEngine(stageRef.current, settingsRef.current, callbacks, early);
      engineRef.current = engine;
      onEngineRef.current?.(engine, (i) => goToRef.current(i));
    };
    start().catch(() => fail('error'));
    return () => {
      cancelled = true;
      if (engineRef.current) onEngineRef.current?.(null, () => {});
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [near, posterOnly, held, waiting, starts]);

  /** The start button has the keyboard, or had it when it went away. */
  const onStartRef = useRef(false);
  // That button is gone once the 3D is there, also when it comes back by itself. The keyboard goes on with the 3D
  useEffect(() => {
    if (!interactive || !(asked || onStartRef.current)) return;
    if (keyboardIsFree()) stageRef.current?.focus({ preventScroll: true });
    onStartRef.current = false;
    setAsked(false);
  }, [asked, interactive]);

  // 設定の反映（編集中のプレビューでも作り直さない）
  const settingsKey = JSON.stringify([
    scene,
    narrow,
    motion,
    props.colors,
    props.modelUrl,
    assets,
    still,
  ]);
  const applied = useRef(settingsKey);
  useEffect(() => {
    if (applied.current === settingsKey) return;
    applied.current = settingsKey;
    engineRef.current?.update(settingsRef.current);
  }, [settingsKey]);
  useEffect(() => setModelError(false), [props.modelUrl]);

  // Buttons and arrow keys go to a whole step; scrolling moves continuously between them. A chosen
  // step stays until the reader really scrolls on: the scroll that brought the button into view may
  // still be on its way when the button is pressed.
  const progressRef = useRef<(() => number) | null>(null);
  const chosenAt = useRef<number | null>(null);
  const goTo = (i: number) => {
    const next = Math.max(0, Math.min(steps.length - 1, i));
    chosenAt.current = progressRef.current?.() ?? null;
    setStep(next);
    engineRef.current?.setStep(next);
  };
  goToRef.current = goTo;
  const stepRef = useRef(step);
  stepRef.current = step;
  const onStep = props.onStep ?? watch?.onStep;
  useEffect(() => onStep?.(step), [step, onStep]);
  useEffect(() => {
    if (state === 'ready') engineRef.current?.setStep(stepRef.current);
  }, [state]);

  const marksKey = steps.map((s) => s.sectionId ?? '').join('|');
  const led = watch?.progress;
  useEffect(() => {
    const root = rootRef.current;
    if (!root || steps.length === 0) return;
    if (layout === 'block' && !scene.motion.scrollLinked) return;
    let marks: Element[] = [];
    if (led) marks = [root];
    else if (layout === 'block')
      marks = [...(stepsRef.current?.querySelectorAll('[data-step]') ?? [])];
    else {
      const story = root.closest('.site-story');
      const sections = [...(story?.querySelectorAll('.site-section') ?? [])];
      marks = marksKey
        .split('|')
        .map((id, i) => sections.find((s) => id && s.id === id) ?? sections[i])
        .filter((m): m is Element => !!m);
    }
    if (marks.length === 0) return;
    const pane = scroller(root);
    let frame = 0;
    const progress = () => {
      if (led) return led();
      const r = pane?.getBoundingClientRect();
      return progressOf(
        marks,
        r ? { top: r.top, height: r.height } : { top: 0, height: window.innerHeight },
      );
    };
    progressRef.current = progress;
    const read = () => {
      frame = 0;
      const p = progress();
      if (chosenAt.current !== null) {
        if (Math.abs(p - chosenAt.current) < 0.25) return;
        chosenAt.current = null;
      }
      const whole = Math.round(p);
      if (whole !== stepRef.current) setStep(whole);
      engineRef.current?.setStep(settingsRef.current.motion ? p : whole);
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(read);
    };
    const on = pane ?? window;
    on.addEventListener('scroll', onScroll, { passive: true });
    if (layout !== 'block') onScroll();
    return () => {
      progressRef.current = null;
      on.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [layout, scene.motion.scrollLinked, steps.length, marksKey, state, led]);

  // What follows the pointer does so even while it is over the text in front of the scene
  useEffect(() => {
    if (!follows || state !== 'ready') return;
    const clamp = (v: number) => Math.max(-1, Math.min(1, v));
    const move = (e: PointerEvent) => {
      const r = stageRef.current?.getBoundingClientRect();
      if (!r || !r.width || e.pointerType === 'touch') return;
      engineRef.current?.point(
        clamp(((e.clientX - r.left) / r.width) * 2 - 1),
        clamp(1 - ((e.clientY - r.top) / r.height) * 2),
      );
    };
    window.addEventListener('pointermove', move, { passive: true });
    if (!window.matchMedia('(hover: none)').matches)
      return () => window.removeEventListener('pointermove', move);
    // Without a pointer the way of the scene through the window leads: 0 in the middle, where it rests
    let frame = 0;
    const read = () => {
      frame = 0;
      const r = stageRef.current?.getBoundingClientRect();
      if (!r?.height) return;
      const y = clamp((window.innerHeight / 2 - r.top - r.height / 2) / window.innerHeight);
      engineRef.current?.point(y, y / 2);
    };
    const scroll = () => {
      frame ||= requestAnimationFrame(read);
    };
    window.addEventListener('scroll', scroll, { passive: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('scroll', scroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [follows, state]);

  const overlay = interactive && spots.length > 0 && (!narrow || layout !== 'block');
  const spotsRef = useRef<HTMLUListElement>(null);
  /** Which link of the list has the keyboard, or -1. */
  const linkRef = useRef(-1);
  // The list is put onto the 3D and taken off it again: whoever is in it stays there
  useEffect(() => {
    setHold(false);
    const link = spotsRef.current?.querySelectorAll('a')[linkRef.current];
    if (keyboardIsFree()) link?.focus({ preventScroll: true });
  }, [overlay]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const engine = engineRef.current;
    if (!engine || still) return;
    const key = e.key;
    if (listed.length && (key === 'ArrowRight' || key === 'ArrowLeft')) {
      goTo(step + (key === 'ArrowRight' ? 1 : -1));
    } else if (key === 'ArrowLeft') engine.nudge(-15, 0);
    else if (key === 'ArrowRight') engine.nudge(15, 0);
    else if (key === 'ArrowUp') engine.nudge(0, 10);
    else if (key === 'ArrowDown') engine.nudge(0, -10);
    else return;
    e.preventDefault();
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!interactive || still || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, at: e.timeStamp, vx: 0, vy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    // Dragging pulls the surface along: to the right, the camera goes left around the subject
    const yaw = -(e.clientX - d.x) * 0.4;
    const pitch = (e.clientY - d.y) * 0.25;
    engineRef.current?.nudge(yaw, pitch);
    const dt = Math.max(1, e.timeStamp - d.at) / 1000;
    drag.current = {
      ...d,
      x: e.clientX,
      y: e.clientY,
      at: e.timeStamp,
      vx: d.vx * 0.6 + (yaw / dt) * 0.4,
      vy: d.vy * 0.6 + (pitch / dt) * 0.4,
    };
  }
  function endDrag(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    drag.current = null;
    if (d && e.timeStamp - d.at < 80) engineRef.current?.release(d.vx, d.vy);
  }

  const hintId = `${scene.id}-hint`;
  const spotPos = new Map(hotspots.map((h) => [h.id, h]));

  const hotspotList =
    spots.length > 0 ? (
      <ul
        ref={spotsRef}
        className="site-scene__hotspots"
        data-overlay={overlay ? 'on' : 'off'}
        aria-label={S.hotspots}
        onFocus={(e) => {
          setHold(true);
          const links = [...e.currentTarget.querySelectorAll('a')];
          linkRef.current = links.findIndex((a) => a.contains(e.target));
        }}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setHold(false);
          linkRef.current = -1;
        }}
      >
        {spots.map((h) => {
          const pos = spotPos.get(h.id);
          const style =
            overlay && pos
              ? {
                  left: pos.x,
                  top: pos.y,
                  visibility: pos.visible ? ('visible' as const) : ('hidden' as const),
                }
              : undefined;
          const href = props.hotspotHrefs[h.id];
          return (
            <li
              key={h.id}
              style={style}
              onPointerEnter={() => setHold(true)}
              onPointerLeave={() => setHold(false)}
            >
              {href ? (
                <a href={href} className="site-scene__hotspot">
                  {h.label}
                </a>
              ) : (
                <span className="site-scene__hotspot">{h.label}</span>
              )}
            </li>
          );
        })}
      </ul>
    ) : null;

  const pauseButton =
    hasMotion && interactive && !reduced ? (
      <button
        type="button"
        className={`site-scene__button${layout === 'block' ? '' : ' site-scene__button--icon'}`}
        aria-pressed={paused}
        aria-label={layout === 'block' ? undefined : paused ? S.resume : S.pause}
        onClick={() => setPaused((p) => !p)}
      >
        {layout !== 'block' ? (
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">
            {paused ? <path d="M5 3l8 5-8 5z" /> : <path d="M4 3h3v10H4zM9 3h3v10H9z" />}
          </svg>
        ) : paused ? (
          S.resume
        ) : (
          S.pause
        )}
      </button>
    ) : null;

  const offered = !posterOnly && (!watch || watch.offer);
  const busy = asked && !interactive && !failed;
  const startButton =
    offered && (waiting || failed || busy) ? (
      <button
        type="button"
        className="site-scene__button site-scene__button--start"
        // A button that is really disabled would lose the keyboard
        aria-disabled={busy || undefined}
        onFocus={() => (onStartRef.current = true)}
        onBlur={() => (onStartRef.current = false)}
        onClick={() => {
          if (busy) return;
          askFor3d();
          setAsked(true);
          setModelError(false);
          setState('loading');
          // Without a connection the browser would put its own error in the place of the page
          if (failed && reason !== 'context-lost' && navigator.onLine && props.reload)
            return props.reload();
          setWaiting(false);
          setStarts((n) => n + 1);
        }}
      >
        {failed ? S.again : S.start}
      </button>
    ) : null;
  let news = '';
  if (busy) news = S.loading;
  // On pages of voxigon the note below says more
  else if (failed && !(props.preview && modelError)) news = S.failed;
  else if (interactive && reason === 'restored') news = S.shown;

  return (
    <div
      ref={rootRef}
      className={`site-scene site-scene--${scene.preset}`}
      data-layout={layout}
      data-scene-preset={scene.preset}
      data-scene-state={shownState}
      data-scene-reason={fallbackByError ? 'load-error' : (reason ?? undefined)}
      data-narrow={narrow ? 'true' : 'false'}
      data-motion={motion && hasMotion ? 'on' : 'off'}
      data-rotate-rpm={info?.rpm ?? 0}
      data-animation={info?.animation ?? ''}
      data-triangles={info?.triangles ?? 0}
      data-using-model={info?.usingModel ? 'true' : 'false'}
      data-step={steps.length ? step : undefined}
      style={
        scene.background.transparent
          ? undefined
          : ({ '--scene-bg': scene.background.color } as CSSProperties)
      }
    >
      <div className="site-scene__viewport">
        <div
          ref={stageRef}
          className="site-scene__stage"
          role="img"
          aria-label={scene.alt || S.scene}
          aria-describedby={interactive ? hintId : undefined}
          // Who was here when the 3D went away stays here
          tabIndex={interactive ? 0 : failed ? -1 : undefined}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <Poster
            image={props.posterUrl}
            srcSet={props.posterSrcSet}
            sizes={props.posterSizes}
            stills={props.stills}
            at={stillSpots(scene, props.shifts)}
            narrow={props.scaled ? narrow : undefined}
            upright={upright}
            lazy={props.lazy}
          />
          {/* The part of a phone that the text leaves free. The engine measures it */}
          {roomy && <div ref={roomRef} className="site-scene__room" />}
          {props.illustrative && <span className="site-scene__badge">{S.badge}</span>}
        </div>
        {overlay && hotspotList}
        {layout !== 'block' && pauseButton}
        {startButton}
      </div>
      {!overlay && hotspotList}
      {interactive && (
        <p id={hintId} className="site-visually-hidden">
          {listed.length ? S.hintSteps : S.hintRotate}
        </p>
      )}
      {/*
        操作の列（一時停止・手順）。動きのある 3D では、実行ファイルが準備できる前（サーバーの HTML）から列の高さを確保し、
        準備ができて一時停止のボタンが出たときに下の内容がずれない（CLS）ようにする。動きを減らす設定・スマホで画像だけを
        出す設定では、CSS で列ごと隠す（実行ファイルも同じ条件でボタンを出さない）。
      */}
      {layout === 'block' && (listed.length > 0 || hasMotion) && (
        <div
          className="site-scene__controls"
          data-motion-only={listed.length === 0 ? '' : undefined}
          data-mobile-display={scene.display.mobile}
        >
          {pauseButton ??
            (hasMotion && listed.length === 0 && (
              <span className="site-scene__button site-scene__button--reserve" aria-hidden="true" />
            ))}
          {listed.length > 0 && (
            <>
              <button
                type="button"
                className="site-scene__button"
                disabled={step === 0}
                onClick={() => goTo(step - 1)}
              >
                {S.prev}
              </button>
              <span className="site-scene__step" aria-live="polite">
                {step + 1} / {listed.length}：{listed[step]?.caption}
              </span>
              <button
                type="button"
                className="site-scene__button"
                disabled={step >= listed.length - 1}
                onClick={() => goTo(step + 1)}
              >
                {S.next}
              </button>
            </>
          )}
        </div>
      )}
      {offered && (
        <p className="site-visually-hidden" aria-live="polite">
          {news}
        </p>
      )}
      {props.preview && modelError && (
        <p className="site-note" role="status">
          {pictured ? S.modelErrorPoster : S.modelErrorShape}
        </p>
      )}
      {listed.length > 0 && (
        <ol ref={stepsRef} className="site-scene__steps">
          {listed.map((s, i) => (
            <li key={s.id} data-step={i} aria-current={i === step ? 'step' : undefined}>
              {s.caption}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
