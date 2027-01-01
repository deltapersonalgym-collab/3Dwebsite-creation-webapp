'use client';

import {
  applyOps,
  deepEqual,
  localizeDocument,
  type EditOp,
  type HeroOverlay,
  type OverlayBox,
  type Page,
  type Section,
} from '@mirai/site-schema';
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { fixedAt } from '@/components/fixed';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import type { SceneEngine } from '@/site-renderer/scene/engine';
import { followLink, framedHref, framedPage } from '@/site-renderer/framed';
import { SitePage } from '@/site-renderer/SitePage';
import type { RenderContext } from '@/site-renderer/types';
import { useActions } from '../actions';
import { useDoc, useStudio, type Zoom } from '../context';
import { useLibrary } from '../library';
import {
  BUTTON_PATH,
  IMAGE_PATH,
  OVERLAY_PATH,
  sameSelection,
  textFieldsOf,
  type Selection,
} from '../model';
import { markKnown } from '../known';
import { usePlaces } from '../places';
import type { SceneTool, ToolHost, ToolMode } from '../scene/SceneTool';
import { movesAnew, stepIndex, stepsOf } from '../scene-ops';
import { ownPart } from '../translate';
import { ElementBar, SceneBar, SectionBar, usePictureSwap } from './Bars';
import {
  boxOf,
  dialogOpen,
  drawnAt,
  elementOf,
  rowsOf,
  sceneMark,
  sectionEl,
  selectionAt,
  textPathOf,
  type Mark,
  watched,
} from './dom';
import {
  clampZoom,
  dragPadding,
  edgeNear,
  fitOverlay,
  frameFor,
  indexAt,
  landing,
  moveOps,
  zoomStop,
  type Gap,
  type Guides,
  type Row,
} from './geometry';
import { InlineText, type Editing, type InlineTextApi } from './InlineText';
import { DropLine, Frame, Holder } from './Marks';
import { edgeScroll, track, trackTwo, type Finger } from './track';

/** Marks and handles change all the time. The page behind them is only drawn again when it changes. */
const Site = memo(SitePage);

interface Layout {
  rows: Row[];
  selected: Mark | null;
  /** Space above and below the content of the selected section. */
  pads: { top: number; bottom: number } | null;
}
const NOTHING: Layout = { rows: [], selected: null, pads: null };

const loadTool = () => import('../scene/SceneTool');

const isScene = (sel: Selection) => sel?.kind === 'scene' || sel?.kind === 'object';
const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');
/** Where typing belongs to a field and not to the canvas. */
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el.tagName));

const SHOWN_FOR = 4000;
/**
 * The camera while changes to the 3D are for one language only. Such a language has the height and the
 * distance to itself, and shares direction and position with all others, steps and phones included. Who
 * pulls at what is shared is told so, instead of a picture that does not follow.
 */
function useOneLanguage() {
  const t = useT();
  const { translating, sceneScope, setSceneScope, lang, say } = useStudio();
  const now = useRef({ t, on: false, setSceneScope, say });
  now.current = { t, on: translating && sceneScope === 'lang', setSceneScope, say };
  const left = useRef<'nothing' | 'some' | 'all'>('nothing');
  const told = useRef(false);
  useEffect(() => void (told.current = false), [sceneScope, lang]);
  return useMemo(
    () => ({
      camera: (changes: Record<string, unknown>) => {
        const own = now.current.on ? ownPart(changes) : changes;
        left.current = !Object.keys(own).length
          ? 'all'
          : deepEqual(own, changes)
            ? 'nothing'
            : 'some';
        return own;
      },
      explain: () => {
        const { t: text, setSceneScope: choose, say: tell } = now.current;
        const what = left.current;
        left.current = 'nothing';
        // Most drags also move sideways a little. Once is enough for those that did something
        if (what === 'nothing' || (what === 'some' && told.current)) return;
        told.current = true;
        tell({
          tone: 'info',
          text: text('canvas.cameraShared'),
          action: { label: text('inspector.scene.scopeAll'), run: () => choose('all') },
        });
      },
      forget: () => void (left.current = 'nothing'),
    }),
    [],
  );
}

/** The 3D stands still while someone works on it. A change to how it moves is shown for a moment. */
function useMotionShown(working: boolean, page: Page): [boolean, () => void] {
  const before = useRef(page);
  const timer = useRef(0);
  const [showing, setShowing] = useState(false);
  const stop = useCallback(() => {
    clearTimeout(timer.current);
    setShowing(false);
  }, []);
  useEffect(() => {
    const was = before.current;
    before.current = page;
    if (!working || was.id !== page.id || !was.scene || !page.scene) return;
    if (!movesAnew(was.scene, page.scene)) return;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShowing(false), SHOWN_FOR);
    setShowing(true);
  }, [working, page]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [showing && working, stop];
}

/**
 * The page itself, as it will be published, with handles on everything that can be changed. The
 * same renderer draws it here and on the visitor's screen.
 */
export function Canvas() {
  const t = useT();
  const labels = useLabels();
  const s = useStudio();
  const { source, doc, page: ownPage } = useDoc();
  const act = useActions();
  const places = usePlaces();
  const { selection, device, lang, playing, suggestion, growing, illustrative, stills } = s;
  const { active, attention } = s;
  const { files } = s.backend;

  /* ---- what is drawn ---- */
  const suggested = useMemo(() => {
    if (!suggestion) return null;
    try {
      return localizeDocument(applyOps(source, suggestion).document, lang);
    } catch {
      return null;
    }
  }, [suggestion, source, lang]);
  const shown = growing ?? suggested ?? doc;
  const page = shown.pages.find((p) => p.id === ownPage.id) ?? ownPage;
  const editable = s.canEdit && !growing && !suggested && !playing;
  const [moving, stopMoving] = useMotionShown(editable && isScene(selection), page);
  const hands = editable && active && isScene(selection) && !moving;

  const [engine, setEngine] = useState<{ it: SceneEngine; goTo: (n: number) => void } | null>(null);
  const engineRef = s.engine;
  const onEngine = useCallback(
    (it: SceneEngine | null, goTo: (n: number) => void) => {
      engineRef.current = it;
      setEngine(it && { it, goTo });
    },
    [engineRef],
  );
  const ctx = useMemo<RenderContext>(
    () => ({
      doc: shown,
      page,
      lang,
      mode: 'preview',
      assetUrl: (ref) => files.url(ref),
      pageHref: framedHref,
      isIllustrative: (ref) => illustrative.has(ref.assetId),
      stills: (id) => (stills && page.scene?.id === id ? stills(page.scene) : null),
      editing: !playing,
      framed: playing,
      still: hands,
      onEngine,
      onStep: s.setStep,
    }),
    [shown, page, lang, files, illustrative, stills, playing, hands, onEngine, s.setStep],
  );

  /* ---- the window it is shown in ---- */
  const view = useRef<HTMLDivElement>(null);
  const frameEl = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = view.current!;
    const read = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [s.round]);
  const whole = page.scene?.display.desktop === 'story';
  const screenW = s.embed?.screen?.width;
  const screenH = s.embed?.screen?.height;
  const frame = useMemo(
    () =>
      room &&
      frameFor(room, device, {
        whole,
        margin: s.narrow || playing ? 8 : 24,
        screen: screenW && screenH ? { width: screenW, height: screenH } : undefined,
      }),
    [room, device, whole, s.narrow, playing, screenW, screenH],
  );
  const scale = frame ? (s.zoom === 'fit' ? frame.fit : s.zoom) : 1;
  const { setScale, setZoom } = s;
  useEffect(() => setScale(scale), [setScale, scale]);

  // The point under the pointer stays where it is while the page grows or shrinks around it
  const anchor = useRef<{ x: number; y: number; fx: number; fy: number } | null>(null);
  const zoomTo = useCallback(
    (next: Zoom, at?: { x: number; y: number }) => {
      const f = frameEl.current?.getBoundingClientRect();
      const v = view.current?.getBoundingClientRect();
      if (f && v) {
        const p = at ?? { x: v.left + v.width / 2, y: v.top + v.height / 2 };
        anchor.current = { ...p, fx: (p.x - f.left) / scale, fy: (p.y - f.top) / scale };
      }
      setZoom(next);
    },
    [scale, setZoom],
  );
  useLayoutEffect(() => {
    const a = anchor.current;
    const f = frameEl.current?.getBoundingClientRect();
    anchor.current = null;
    if (!a || !f || !view.current) return;
    view.current.scrollLeft += f.left + a.fx * scale - a.x;
    view.current.scrollTop += f.top + a.fy * scale - a.y;
  }, [scale]);

  /* ---- where things are ---- */
  const [layout, setLayout] = useState<Layout>(NOTHING);
  const [edit, setEdit] = useState<Editing | null>(null);
  const inline = useRef<InlineTextApi | null>(null);
  const picked = useRef(selection);
  picked.current = selection;
  const measure = useCallback(() => {
    const el = root.current;
    if (!el) return;
    const sel = picked.current;
    const target = elementOf(el, sel);
    const css = target && sel?.kind === 'section' ? getComputedStyle(target) : null;
    const seen = drawnAt(el, scale);
    const next: Layout = {
      rows: rowsOf(el, seen),
      selected: !target
        ? null
        : isScene(sel)
          ? sceneMark(target, el, seen)
          : { box: boxOf(target, el, seen) },
      pads: css && {
        top: parseFloat(css.paddingTop) || 0,
        bottom: parseFloat(css.paddingBottom) || 0,
      },
    };
    setLayout((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  }, [scale]);
  const ready = !!frame;
  useLayoutEffect(measure, [measure, ctx, selection, frame, edit, active]);
  // Pictures and fonts that arrive later change the sizes. The page alone would not tell: a short one
  // fills the screen either way
  const watch = useRef<{ observer: ResizeObserver; seen: Set<Element> } | null>(null);
  useEffect(() => {
    if (!ready) return;
    const observer = new ResizeObserver(measure);
    watch.current = { observer, seen: new Set() };
    return () => {
      observer.disconnect();
      watch.current = null;
    };
  }, [measure, ready]);
  useEffect(() => {
    if (!watch.current || !root.current) return;
    const { observer, seen } = watch.current;
    const now = watched(root.current, selection);
    for (const el of seen) if (!now.has(el)) observer.unobserve(el);
    for (const el of now) if (!seen.has(el)) observer.observe(el);
    watch.current.seen = now;
  }, [measure, ready, ctx, selection]);

  const yOf = (clientY: number) => (clientY - root.current!.getBoundingClientRect().top) / scale;

  /* ---- the 3D ---- */
  const [mode, setMode] = useState<ToolMode>('move');
  const tool = useRef<SceneTool | null>(null);
  const live = useRef({ s, page, mode, t });
  live.current = { s, page, mode, t };
  const oneLanguage = useOneLanguage();
  const host = useMemo<ToolHost>(() => {
    const op = (changes: Record<string, unknown>): EditOp[] => [
      { op: 'update_scene', pageId: live.current.page.id, changes },
    ];
    const sceneIn = (saved: boolean) => {
      const { s: now, page: p } = live.current;
      const { settled, doc: current } = now.store.get();
      const from = localizeDocument(saved ? settled : current, now.lang);
      return (from.pages.find((x) => x.id === p.id) ?? p).scene!;
    };
    return {
      scene: () => sceneIn(true),
      shown: () => sceneIn(false),
      step: () => stepIndex(sceneIn(true), live.current.s.step),
      device: () => live.current.s.device,
      camera: oneLanguage.camera,
      preview: (c) => {
        live.current.s.preview(c && op(c));
        if (!c) oneLanguage.forget();
      },
      commit: (c) => {
        live.current.s.commit(op(c));
        markKnown(live.current.s.selection?.kind === 'object' ? 'objectDrag' : 'cameraDrag');
        oneLanguage.explain();
      },
      type: (key, c) => {
        live.current.s.type(key, op(c));
        oneLanguage.explain();
      },
      cursor: (name) => {
        const stage = root.current?.querySelector<HTMLElement>('.site-scene__stage');
        if (stage) stage.style.cursor = name ?? '';
      },
    };
  }, [oneLanguage]);
  const objectId = selection?.kind === 'object' ? selection.objectId : null;
  const object = useRef(objectId);
  object.current = objectId;
  // The handles are small beside the engine. They are fetched with it: whoever selects something pulls at it at once
  const handles = editable && !!engine;
  useEffect(() => {
    // If they do not arrive, the selection asks again and says so
    if (handles) void loadTool().catch(() => {});
  }, [handles]);
  useEffect(() => {
    if (!hands || !engine) return;
    let gone = false;
    let mine: SceneTool | null = null;
    loadTool().then(
      ({ SceneTool: Tool }) => {
        if (gone) return;
        mine = tool.current = new Tool(engine.it, host);
        mine.mode = live.current.mode;
        mine.select(object.current);
      },
      () => {
        if (gone) return;
        const { s: now, t: text } = live.current;
        now.say({ tone: 'error', text: text('canvas.view.handlesMissing') });
      },
    );
    return () => {
      gone = true;
      mine?.dispose();
      tool.current = null;
    };
  }, [hands, engine, host]);
  useEffect(() => tool.current?.select(objectId), [objectId]);
  useEffect(() => tool.current?.rescale(), [scale]);
  useEffect(() => {
    if (tool.current) tool.current.mode = mode;
  }, [mode]);

  const pick3d = (e: { clientX: number; clientY: number }): Selection => {
    const canvas = root.current?.querySelector('.site-scene__canvas');
    const r = canvas?.getBoundingClientRect();
    const id =
      r && engine
        ? engine.it.pick(
            ((e.clientX - r.left) / r.width) * 2 - 1,
            1 - ((e.clientY - r.top) / r.height) * 2,
          )
        : null;
    // Without a model of its own the scene shows a stand-in, which is not an object
    if (!id || (id === page.scene?.id && !page.scene.model)) return { kind: 'scene' };
    return { kind: 'object', objectId: id };
  };

  /**
   * Turning the scene, moving an object or pulling a handle. A press alone only selects. A second
   * finger takes over from the first: together they move the picture and bring the camera closer.
   */
  const held = useRef<{ finger: Finger; leave(): void } | null>(null);
  const take3d = (e: ReactPointerEvent) => {
    const it = tool.current;
    if (!it) return;
    const from = e.nativeEvent;
    if (!from.isPrimary) {
      const one = held.current;
      if (!one) return;
      held.current = null;
      one.leave();
      it.cancel();
      return trackTwo([one.finger, from], {
        move: ({ x, y, spread }) => it.pinch(x, y, spread),
        end: () => it.up(),
        cancel: () => it.cancel(),
      });
    }
    const hit = pick3d(from);
    const other =
      objectId && hit?.kind === 'object' && hit.objectId !== objectId ? hit.objectId : null;
    // A drag starts from where the arrow keys have brought things
    s.store.finish();
    it.down(from);
    const grabbed = it.grabbed;
    const lifted = (then: () => void) => () => {
      held.current = null;
      then();
    };
    const leave = track(from, {
      begin: () => {
        // Another object is dragged right away, without a click to select it first
        if (!other || grabbed) return;
        it.select(other);
        it.down(from);
        s.select({ kind: 'object', objectId: other });
      },
      move: (m) => {
        if (held.current) held.current.finger = m;
        it.move(m);
      },
      end: lifted(() => it.up()),
      press: lifted(() => it.cancel()),
      cancel: lifted(() => it.cancel()),
    });
    held.current = { finger: from, leave };
  };

  /* ---- moving around: wheel, pinch, Space ---- */
  const zoomNow = useRef({ zoomTo, scale });
  zoomNow.current = { zoomTo, scale };
  useEffect(() => {
    const el = view.current!;
    const wheel = (e: WheelEvent) => {
      if (!attention.wheel()) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const by = Math.max(-25, Math.min(25, e.deltaY));
        const over = e.target instanceof Element && e.target.closest('.site-scene');
        if (over && tool.current) return tool.current.dolly(e.deltaY);
        const { zoomTo: to, scale: now } = zoomNow.current;
        to(clampZoom(now * Math.exp(-by * 0.012)), { x: e.clientX, y: e.clientY });
      } else if (pane.current && !pane.current.contains(e.target as Node)) {
        // Beside the page the wheel still means the page
        const before = pane.current.scrollTop;
        pane.current.scrollTop += e.deltaY;
        // One of the two moves, not the page around the studio as well
        if (pane.current.scrollTop !== before) e.preventDefault();
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [attention]);
  const [panning, setPanning] = useState(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || typing(e.target) || dialogOpen()) return;
      if (!attention.keys()) return;
      e.preventDefault();
      setPanning(true);
    };
    const up = (e: KeyboardEvent) => e.code === 'Space' && setPanning(false);
    const lost = () => setPanning(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', lost);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', lost);
    };
  }, [attention]);
  const pan = (e: ReactPointerEvent) => {
    if (!(e.button === 1 || (panning && e.button === 0))) return;
    e.preventDefault();
    e.stopPropagation();
    let { clientX: x, clientY: y } = e;
    track(e.nativeEvent, {
      threshold: 0,
      move: (m) => {
        const [v, p] = [view.current!, pane.current!];
        v.scrollLeft -= m.clientX - x;
        const before = v.scrollTop;
        v.scrollTop -= m.clientY - y;
        p.scrollTop -= (m.clientY - y - (before - v.scrollTop)) / scale;
        [x, y] = [m.clientX, m.clientY];
      },
      end: () => {},
    });
  };

  /* ---- sections ---- */
  const [drag, setDrag] = useState<{
    name: string;
    from?: string;
    gap: Gap;
    x: number;
    y: number;
  } | null>(null);
  const putSection = (id: string, at: number) => {
    const rows = layout.rows.filter((r) => r.id !== id);
    const ops = moveOps(act.pageNow(), rows, id, at, device);
    if (ops.length)
      s.commitSource(
        ops,
        t(device === 'mobile' ? 'studio.summary.moveMobile' : 'studio.summary.move'),
      );
  };
  const shiftSection = (id: string, dir: -1 | 1) => {
    const at = layout.rows.findIndex((r) => r.id === id);
    if (at < 0 || at + dir < 0 || at + dir >= layout.rows.length) return;
    putSection(id, at + dir);
    requestAnimationFrame(() => reveal({ sectionId: id }));
  };
  const dragSection = (e: ReactPointerEvent, section: Section) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const rows = layout.rows.filter((r) => r.id !== section.id);
    const name = labels.section(section);
    let last = { x: e.clientX, y: e.clientY };
    let gap: Gap = { at: layout.rows.findIndex((r) => r.id === section.id), y: 0 };
    const aim = () => {
      gap = landing(rows, yOf(last.y));
      setDrag({ name, from: section.id, gap, ...fixedAt(s.root.current, last) });
    };
    const edge = edgeScroll(pane.current!, aim);
    const stop = () => {
      edge.stop();
      setDrag(null);
    };
    track(e.nativeEvent, {
      threshold: 4,
      move: (m) => {
        last = { x: m.clientX, y: m.clientY };
        edge.at(last.y);
        aim();
      },
      end: () => {
        stop();
        putSection(section.id, gap.at);
      },
      cancel: stop,
    });
  };

  /* ---- space inside a section ---- */
  const [pad, setPad] = useState<{ side: 'top' | 'bottom'; both: boolean } | null>(null);
  const dragPad = (e: ReactPointerEvent, sectionId: string, side: 'top' | 'bottom') => {
    if (e.button !== 0 || !layout.pads) return;
    e.stopPropagation();
    const start = layout.pads[side];
    let ops: EditOp[] | null = null;
    const stop = () => setPad(null);
    track(e.nativeEvent, {
      cursor: 'ns-resize',
      move: (m) => {
        const value = dragPadding(start, (m.clientY - e.clientY) / scale, m.shiftKey);
        const sides = m.altKey ? (['top', 'bottom'] as const) : [side];
        const style = Object.fromEntries(
          sides.map((k) => [k === 'top' ? 'padTop' : 'padBottom', value]),
        );
        ops = [
          {
            op: 'update_section',
            pageId: page.id,
            sectionId,
            changes: { style: device === 'mobile' ? { mobile: style } : style },
          },
        ];
        setPad({ side, both: m.altKey });
        s.preview(ops);
      },
      end: () => {
        stop();
        if (ops) s.commit(ops);
      },
      cancel: () => {
        stop();
        s.preview(null);
      },
    });
  };
  const typePad = (e: ReactKeyboardEvent, sectionId: string, side: 'top' | 'bottom') => {
    const dir = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!dir || !layout.pads) return;
    e.preventDefault();
    e.stopPropagation();
    const value = dragPadding(layout.pads[side], dir * (e.shiftKey ? 16 : 4));
    const style = { [side === 'top' ? 'padTop' : 'padBottom']: value };
    s.type(`${sectionId}.pad.${side}`, [
      {
        op: 'update_section',
        pageId: page.id,
        sectionId,
        changes: { style: device === 'mobile' ? { mobile: style } : style },
      },
    ]);
  };

  /* ---- texts placed on the hero ---- */
  const [guides, setGuides] = useState<(Guides & { area: Mark['box'] }) | null>(null);
  const overlayAt = (sectionId: string, path: string): HeroOverlay | undefined => {
    const id = OVERLAY_PATH.exec(path)?.[1];
    const section = page.sections.find((x) => x.id === sectionId);
    return section?.type === 'hero' ? section.props.overlays?.find((o) => o.id === id) : undefined;
  };
  const placeOf = (o: HeroOverlay): OverlayBox =>
    device === 'mobile' ? (o.mobileBox ?? o.box) : o.box;
  const overlayOps = (sectionId: string, overlayId: string, box: OverlayBox): EditOp[] => [
    { op: 'set_overlay_box', pageId: page.id, sectionId, overlayId, device, box },
  ];
  const overlaySummary = () =>
    t(device === 'mobile' ? 'studio.summary.overlayMoveMobile' : 'studio.summary.overlayMove');
  /** The area it is placed in, and what it can catch on. */
  const overlayField = (sectionId: string, o: HeroOverlay) => {
    const section = page.sections.find((x) => x.id === sectionId);
    const el = sectionEl(root.current, sectionId)?.querySelector(`[data-vx-overlay="${o.id}"]`);
    const area = el?.closest('.site-hero');
    if (!el || !area || section?.type !== 'hero') return null;
    const [r, a] = [el.getBoundingClientRect(), area.getBoundingClientRect()];
    return {
      area,
      width: a.width,
      height: a.height,
      own: (r.height / a.height) * 100,
      others: (section.props.overlays ?? []).filter((x) => x.id !== o.id).map(placeOf),
    };
  };
  const dragOverlay = (
    e: ReactPointerEvent,
    sectionId: string,
    o: HeroOverlay,
    how: 'move' | 'resize',
  ) => {
    const field = overlayField(sectionId, o);
    if (e.button !== 0 || !field) return;
    e.stopPropagation();
    const start = placeOf(o);
    let box = start;
    const area = boxOf(field.area, root.current!, scale);
    track(e.nativeEvent, {
      cursor: how === 'move' ? 'grabbing' : 'ew-resize',
      move: (m) => {
        const dx = ((m.clientX - e.clientX) / field.width) * 100;
        const dy = ((m.clientY - e.clientY) / field.height) * 100;
        const fit = fitOverlay(
          how === 'move'
            ? { ...start, x: start.x + dx, y: start.y + dy }
            : { ...start, w: start.w + dx },
          {
            mode: how,
            height: field.own,
            others: field.others,
            snap: !m.metaKey && !m.ctrlKey,
          },
        );
        box = fit.box;
        setGuides({ ...fit.guides, area });
        s.preview(overlayOps(sectionId, o.id, box));
      },
      end: () => {
        setGuides(null);
        s.commit(overlayOps(sectionId, o.id, box), overlaySummary());
      },
      cancel: () => {
        setGuides(null);
        s.preview(null);
      },
    });
  };
  /** Arrow keys: one percent of the area at a time, five with Shift. With Alt the width. */
  const nudgeOverlay = (dx: number, dy: number, how: { far: boolean; size: boolean }) => {
    if (selection?.kind !== 'element') return false;
    const o = overlayAt(selection.sectionId, selection.path);
    const field = o && overlayField(selection.sectionId, o);
    if (!o || !field) return false;
    const by = how.far ? 5 : 1;
    const now = placeOf(o);
    const { box } = fitOverlay(
      how.size
        ? { ...now, w: now.w + dx * by }
        : { ...now, x: now.x + dx * by, y: now.y + dy * by },
      { mode: how.size ? 'resize' : 'move', height: field.own, snap: false },
    );
    return s.type(`overlay.${o.id}`, overlayOps(selection.sectionId, o.id, box), {
      summary: overlaySummary(),
    });
  };

  /* ---- two buttons side by side ---- */
  const [swapLine, setSwapLine] = useState<Mark['box'] | null>(null);
  const dragButton = (e: ReactPointerEvent, sectionId: string, path: string) => {
    if (e.button !== 0) return;
    const own = sectionEl(root.current, sectionId)?.querySelector<HTMLElement>(
      `[data-vx-cta="${path}"]`,
    );
    const other = [
      ...(own?.closest('[data-vx-actions]')?.querySelectorAll<HTMLElement>('[data-vx-cta]') ?? []),
    ].find((x) => x !== own);
    if (!own || !other) return;
    e.stopPropagation();
    const [a, b] = [own, other].map((el) => boxOf(el, root.current!, scale)) as [
      Mark['box'],
      Mark['box'],
    ];
    const row = Math.abs(a.y - b.y) < 4;
    const [from, to, size] = row ? [a.x, b.x, b.w] : [a.y, b.y, b.h];
    let crossed = false;
    const stop = () => setSwapLine(null);
    track(e.nativeEvent, {
      threshold: 4,
      move: (m) => {
        const r = root.current!.getBoundingClientRect();
        const p = row ? (m.clientX - r.left) / scale : (m.clientY - r.top) / scale;
        crossed = from < to ? p > to + size / 2 : p < to + size / 2;
        const line = from < to ? to + size + 5 : to - 7;
        setSwapLine(
          !crossed
            ? null
            : row
              ? { x: line, y: b.y, w: 2, h: b.h }
              : { x: b.x, y: line, w: b.w, h: 2 },
        );
      },
      end: () => {
        stop();
        if (crossed) act.swapCta(sectionId, path);
      },
      cancel: stop,
    });
  };

  /* ---- text ---- */
  const startText = (sectionId: string, path: string, point?: { x: number; y: number }) => {
    const text = textPathOf(path);
    const section = page.sections.find((x) => x.id === sectionId);
    const there = elementOf(root.current, { kind: 'element', sectionId, path: text });
    if (!editable || !there || !section || !textFieldsOf(section).some((f) => f.path === text))
      return;
    s.select({ kind: 'element', sectionId, path });
    setEdit({ sectionId, path: text, point });
  };
  const editedSection = edit && page.sections.find((x) => x.id === edit.sectionId);

  /* ---- pointing at things ---- */
  const [hover, setHover] = useState<Mark | null>(null);
  const [gap, setGap] = useState<Gap | null>(null);
  const over = useRef<Element | null>(null);
  const leave = () => {
    over.current = null;
    setHover(null);
    setGap(null);
    tool.current?.hover(null);
  };
  const markOf = (el: HTMLElement, sel: Selection): Mark =>
    isScene(sel) ? sceneMark(el, root.current!, scale) : { box: boxOf(el, root.current!, scale) };
  const onPointerMove = (e: ReactPointerEvent) => {
    if (e.buttons || playing || e.pointerType === 'touch') return;
    const target = e.target as Element;
    if (target.closest('.vx-marks')) return;
    const on3d = !!target.closest('.site-scene');
    if (tool.current) tool.current.hover(on3d ? e.nativeEvent : null);
    const sel = selectionAt(target);
    const el = elementOf(root.current, sel);
    if (el !== over.current) {
      over.current = el;
      setHover(
        el && !sameSelection(sel, selection) && !(on3d && isScene(selection))
          ? markOf(el, sel)
          : null,
      );
    }
    const near =
      editable && !hands && !edit ? edgeNear(layout.rows, yOf(e.clientY), 18 / scale) : null;
    if (near?.y !== gap?.y) setGap(near);
  };
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: ReactPointerEvent) => {
    pressed.current = { x: e.clientX, y: e.clientY };
    if (!editable || e.button !== 0) return;
    const target = e.target as Element;
    if (moving && target.closest('.site-scene')) return stopMoving();
    if (hands && target.closest('.site-scene')) return take3d(e);
    const cta = target.closest<HTMLElement>('[data-vx-cta]')?.dataset.vxCta;
    if (cta && selection?.kind === 'element' && selection.path === cta)
      dragButton(e, selection.sectionId, cta);
  };
  const onClick = (e: ReactMouseEvent) => {
    const target = e.target as Element;
    // While the page is tried out, its links lead where they will lead later
    if (playing) {
      const receive = target.closest('.site-form button') && places('forms');
      if (receive && 'run' in receive) return receive.run();
      return followLink(e, root.current!, (id) => {
        s.openPage(id);
        pane.current?.scrollTo({ top: 0 });
      });
    }
    // Links, buttons and forms of the site are things to edit here
    e.preventDefault();
    const linked = framedPage(target.closest('a')?.getAttribute('href'));
    if ((e.metaKey || e.ctrlKey) && linked) return s.openPage(linked);
    const p = pressed.current;
    // Turning the 3D is not a click on it
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) return;
    setHover(null);
    s.select(target.closest('.site-scene') ? pick3d(e) : selectionAt(target));
  };
  const onDoubleClick = (e: ReactMouseEvent) => {
    if (!editable) return;
    const sel = selectionAt(e.target as Element);
    if (sel?.kind !== 'element') return;
    if (!IMAGE_PATH.test(sel.path))
      return startText(sel.sectionId, sel.path, { x: e.clientX, y: e.clientY });
    root.current?.querySelector<HTMLElement>('[data-testid="picture-replace"]')?.click();
  };
  const { store } = s;
  useEffect(() => {
    if (active) return;
    inline.current?.save();
    store.finish();
    setEdit(null);
    over.current = null;
    setHover(null);
    setGap(null);
  }, [active, store]);

  /* ---- pictures dropped from the desktop ---- */
  const { upload } = useLibrary('image');
  const swapPicture = usePictureSwap();
  const pictureAt = (e: DragEvent) => {
    const el = (e.target as Element).closest<HTMLElement>('[data-vx-image]');
    const id = el?.closest('section')?.id;
    const section = page.sections.find((x) => x.id === id);
    return el && section ? { el, section, path: el.dataset.vxPath! } : null;
  };
  const onDragOver = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const at = editable ? pictureAt(e) : null;
    e.dataTransfer.dropEffect = at ? 'copy' : 'none';
    if (over.current === (at?.el ?? null)) return;
    over.current = at?.el ?? null;
    setHover(at && { box: boxOf(at.el, root.current!, scale) });
  };
  const onDrop = async (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const at = editable ? pictureAt(e) : null;
    const files = [...e.dataTransfer.files].slice(0, 1);
    leave();
    if (!at) return;
    const [added] = await upload(files);
    if (
      added?.asset.kind === 'image' &&
      !swapPicture(at.section.id, at.path, { assetId: added.asset.id })
    )
      s.say({ tone: 'info', text: t('panels.assets.added', { name: added.asset.name }) });
  };

  /* ---- for the rest of the studio ---- */
  const reveal = (target: { sectionId: string } | 'scene' | { step: number }) => {
    const box = pane.current;
    if (!box || !root.current) return;
    let el: HTMLElement | null;
    let middle = false;
    if (target === 'scene') el = root.current.querySelector('.site-scene');
    else if ('step' in target) {
      const scene = page.scene;
      if (!scene) return;
      if (scene.display.desktop !== 'story') {
        el = root.current.querySelector('.site-scene');
        engine?.goTo(target.step);
      } else {
        const named = stepsOf(scene)[target.step]?.sectionId;
        el =
          (named && sectionEl(root.current, named)) ||
          root.current.querySelectorAll<HTMLElement>('.site-story .site-section')[target.step] ||
          null;
        middle = true;
      }
    } else el = sectionEl(root.current, target.sectionId);
    if (!el?.offsetParent) return;
    const [r, b] = [el.getBoundingClientRect(), box.getBoundingClientRect()];
    const visible = r.top >= b.top - 1 && r.bottom <= b.bottom + 1;
    if (visible && !middle) return;
    // A story is read with the text in the middle. Anything tall starts at the top
    const room = b.height - r.height;
    const top = r.top - b.top - (middle || room > 0 ? room / 2 : 0);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({ top: box.scrollTop + top / scale, behavior: calm ? 'auto' : 'smooth' });
  };
  useImperativeHandle(s.canvas, () => ({
    editText: () => {
      if (selection?.kind === 'element') startText(selection.sectionId, selection.path);
    },
    saveText: () => inline.current?.save(),
    reveal,
    shift: shiftSection,
    zoomBy: (dir) => zoomTo(zoomStop(scale, dir)),
    zoomTo: (next) => zoomTo(next),
    setMode,
    nudge: (dx, dy, how) =>
      selection?.kind === 'object'
        ? !!tool.current?.nudge(dx, dy, how.far)
        : nudgeOverlay(dx, dy, how),
    place: (point) => {
      const b = pane.current?.getBoundingClientRect();
      const inside =
        point &&
        b &&
        point.x >= b.left &&
        point.x <= b.right &&
        point.y >= b.top &&
        point.y <= b.bottom;
      if (!inside || !editable) {
        setDrag(null);
        return null;
      }
      const at = landing(layout.rows, yOf(point.y));
      setDrag({ name: '', gap: at, ...point });
      return indexAt(act.pageNow(), layout.rows, at.at);
    },
  }));

  // A page just opened starts at its top
  useEffect(() => void pane.current?.scrollTo({ top: 0 }), [ownPage.id]);
  useLayoutEffect(() => {
    for (const box of [pane.current, view.current])
      box?.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [s.round]);
  useEffect(() => {
    if (!playing) root.current?.querySelector('#site-menu')?.removeAttribute('data-open');
  }, [playing]);

  /* ---- marks ---- */
  const section =
    selection && 'sectionId' in selection
      ? page.sections.find((x) => x.id === selection.sectionId)
      : undefined;
  const { selected, rows, pads } = layout;
  const box = selected?.box;
  const overlay = selection?.kind === 'element' && overlayAt(selection.sectionId, selection.path);
  const insertLine =
    s.insertAt === null
      ? null
      : (rows.find((r) => r.id === page.sections[s.insertAt!]?.id)?.top ?? rows.at(-1)?.bottom);
  const busy = !!(drag || guides || pad || swapLine);

  const marks = !playing && active && frame && (
    <div
      className="vx-marks"
      onPointerMove={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {hover && !busy && !edit && <Frame mark={hover} kind="hover" inset={!!hover.pinned} />}
      {drag?.from && box && <div className="vx-lifted" style={place(box)} />}

      {selected && box && !edit && (
        <Frame
          mark={selected}
          kind="selected"
          inset={selection?.kind !== 'element'}
          testId="selection-box"
        >
          {isScene(selection) && page.scene && editable && (
            <div className="vx-scenebar" style={{ zoom: 1 / scale }}>
              <SceneBar
                scene={page.scene}
                selection={selection}
                mode={mode}
                onMode={setMode}
                hands={!!engine}
              />
            </div>
          )}
        </Frame>
      )}

      {editable && selection?.kind === 'section' && section && box && pads && !drag && (
        <>
          {(['top', 'bottom'] as const).map((side) => {
            const size = pads[side];
            const active = pad && (pad.side === side || pad.both);
            const y = side === 'top' ? box.y : box.y + box.h - size;
            return (
              <div
                key={side}
                className="vx-pad"
                data-active={active || undefined}
                style={{ left: box.x, width: box.w }}
              >
                <div className="vx-pad__band" style={{ top: y, height: size }}>
                  <span>{Math.round(size)}</span>
                </div>
                <button
                  type="button"
                  className="vx-pad__grip"
                  data-testid={`pad-${side}`}
                  aria-label={`${t(side === 'top' ? 'canvas.part.padTop' : 'canvas.part.padBottom')} ${Math.round(size)}px`}
                  style={{
                    top:
                      side === 'top'
                        ? box.y + Math.max(size, 20 / scale)
                        : box.y + box.h - 20 / scale,
                  }}
                  onPointerDown={(e) => dragPad(e, section.id, side)}
                  onKeyDown={(e) => typePad(e, section.id, side)}
                />
              </div>
            );
          })}
        </>
      )}

      {editable && overlay && box && selection?.kind === 'element' && !edit && (
        <div
          className="vx-overlaymove"
          style={place(box)}
          role="button"
          tabIndex={0}
          aria-label={t('canvas.part.overlayMove', { name: overlay.text })}
          data-testid="overlay-move"
          onPointerDown={(e) => dragOverlay(e, selection.sectionId, overlay, 'move')}
          onDoubleClick={(e) =>
            startText(selection.sectionId, selection.path, { x: e.clientX, y: e.clientY })
          }
        >
          <span
            className="vx-overlaymove__width"
            data-testid="overlay-resize"
            title={t('canvas.part.overlayResize')}
            onPointerDown={(e) => dragOverlay(e, selection.sectionId, overlay, 'resize')}
          />
        </div>
      )}
      {guides && guides.x !== null && (
        <div
          className="vx-guide"
          data-testid="align-guide"
          data-axis="x"
          style={{
            left: guides.area.x + (guides.x / 100) * guides.area.w,
            top: guides.area.y,
            height: guides.area.h,
          }}
        />
      )}
      {guides && guides.y !== null && (
        <div
          className="vx-guide"
          data-testid="align-guide"
          data-axis="y"
          style={{
            top: guides.area.y + (guides.y / 100) * guides.area.h,
            left: guides.area.x,
            width: guides.area.w,
          }}
        />
      )}
      {swapLine && <div className="vx-swapline" style={place(swapLine)} />}

      {editable && section && box && !edit && !busy && (
        <Holder box={box} scale={scale} inside={selection?.kind === 'section'}>
          {selection?.kind === 'section' ? (
            <SectionBar
              section={section}
              first={rows[0]?.id === section.id}
              last={rows.at(-1)?.id === section.id}
              onGrip={(e) => dragSection(e, section)}
              onShift={(dir) => shiftSection(section.id, dir)}
            />
          ) : selection?.kind === 'element' ? (
            <ElementBar
              section={section}
              path={selection.path}
              onEdit={() => startText(section.id, selection.path)}
              onSwap={(e) =>
                BUTTON_PATH.test(selection.path) && dragButton(e, section.id, selection.path)
              }
            />
          ) : null}
        </Holder>
      )}

      {editable && gap && !busy && s.insertAt === null && (
        <div className="vx-insert" style={{ top: gap.y }}>
          <button
            type="button"
            aria-label={t('canvas.part.insert')}
            title={t('canvas.part.insert')}
            data-testid="insert-here"
            style={{ zoom: 1 / scale }}
            onClick={() => {
              // Opening a panel clears the place, so the place comes second
              s.openPanel('add');
              s.setInsertAt(indexAt(act.pageNow(), rows, gap.at));
              setGap(null);
            }}
          >
            <Icon name="plus" size={14} />
          </button>
        </div>
      )}
      {insertLine != null && !drag && <DropLine y={insertLine} testId="insert-line" />}
      {drag && (
        <DropLine
          y={drag.gap.y}
          note={device === 'mobile' && drag.from ? t('canvas.part.phoneOrder') : undefined}
        />
      )}

      {edit && editedSection && root.current && (
        <InlineText
          key={`${edit.sectionId}.${edit.path}`}
          ref={inline}
          editing={edit}
          section={editedSection}
          root={root.current}
          scale={scale}
          onClose={() => setEdit(null)}
        />
      )}
    </div>
  );

  return (
    <>
      <div
        ref={view}
        className="vx-view"
        role="region"
        aria-label={t('canvas.view.label')}
        data-panning={panning || undefined}
        onPointerDownCapture={pan}
        onClick={(e) => {
          // Beside the page: nothing selected, the inspector shows the page
          if (e.target === e.currentTarget && !playing) s.select(null);
        }}
        onDragOver={onDragOver}
        onDrop={(e) => void onDrop(e)}
      >
        {frame && (
          <div
            ref={frameEl}
            className="vx-frame"
            style={{
              width: frame.width * scale,
              height: frame.height * scale,
              // Seen below a page that is shorter than the frame, as in a browser
              background: ctx.doc.theme.colors.background,
            }}
          >
            <div
              className="vx-scaler"
              style={
                {
                  width: frame.width,
                  height: frame.height,
                  transform: `scale(${scale})`,
                  '--s': scale,
                } as CSSProperties
              }
            >
              <div
                ref={pane}
                className="vx-scroll"
                data-scroller=""
                style={{ '--site-vh': `${frame.screen / 100}px` } as CSSProperties}
              >
                <div
                  ref={root}
                  className="vx-page"
                  data-hands={hands || undefined}
                  tabIndex={-1}
                  data-testid="preview"
                  data-device={device}
                  data-scale={scale.toFixed(3)}
                  data-editing={edit ? 'true' : 'false'}
                  data-body-font={ctx.doc.theme.typography.bodyFont}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerLeave={leave}
                  onMouseDown={(e) => {
                    // Fields and links of the site do not take the focus while they are edited
                    if (playing || (e.target as Element).closest('.vx-marks')) return;
                    e.preventDefault();
                    root.current?.focus({ preventScroll: true });
                  }}
                  onClick={onClick}
                  onDoubleClick={onDoubleClick}
                  onSubmit={(e) => e.preventDefault()}
                >
                  <Site ctx={ctx} />
                  {marks}
                </div>
                {page.sections.length === 0 && editable && (
                  <div className="vx-blank">
                    <p>{t('canvas.view.empty')}</p>
                    <button
                      type="button"
                      className="vx-btn vx-btn--main"
                      onClick={() => s.openPanel('add')}
                    >
                      {t('canvas.view.addFirst')}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      {drag?.name && (
        <span className="vx-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          {drag.name}
        </span>
      )}
    </>
  );
}

const place = (b: Mark['box']): CSSProperties => ({
  left: b.x,
  top: b.y,
  width: b.w,
  height: b.h,
});
