'use client';

import {
  defaultLang,
  localizeDocument,
  siteLangs,
  type EditOp,
  type Page,
  type Scene,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react';
import { useT } from '@/i18n/client';
import { ApiError } from '@/lib/api-client';
import type { SceneEngine } from '@/site-renderer/scene/engine';
import type { Stills } from '@/site-renderer/scene/stills';
import type { DraftPayload, StudioExtension } from '../studio-types';
import type { StudioBackend } from './backend';
import { useAttention, useOwnWidth, type Attention, type Embedding } from './embed';
import { unsaved } from './held';
import { isBlank, stillThere, type Device, type Selection } from './model';
import { refusal } from './refusal';
import type { ToolMode } from './scene/SceneTool';
import { share } from './share';
import { EditorStore, type EditorEvent, type EditorState } from './store';
import { routeEdit } from './translate';

export interface StudioProps {
  /** Where the site is kept, and what else there is around the studio. */
  backend: StudioBackend;
  canEdit: boolean;
  /** The product has AI here. Without it nothing in the studio offers any. */
  ai: boolean;
  /** Owners and admins can lock colors, fonts and the logo (M09). */
  canManageBrand?: boolean;
  brandLocked?: boolean;
  initial: DraftPayload;
  illustrativeAssetIds: string[];
  extensions: StudioExtension[];
  /** Language and panel to start with. Left out, the document decides. */
  startLang?: SiteLang;
  startPanel?: PanelKey;
  /** Picture of a scene, shown on the canvas until its 3D runs. */
  stills?: (scene: Scene) => Stills | null;
  /** Set while the studio is a part of another page. */
  embed?: Embedding;
}

export type PanelKey =
  | 'add'
  | 'layers'
  | 'assets'
  | 'ai'
  | 'design'
  | 'languages'
  | 'history'
  | 'keys';

export interface Notice {
  id: number;
  tone: 'ok' | 'error' | 'info';
  text: string;
  /** What changed, one line per change. */
  changes?: string[];
  action?: { label: string; run: () => void };
  /** The document the action belongs to. The notice goes away with the next change. */
  until?: SiteDocument;
}

/** What the canvas offers to the rest of the studio. */
export interface CanvasApi {
  /** Starts editing the selected text in place. */
  editText(): void;
  /** Saves what is written in place so far. The field stays open. */
  saveText(): void;
  /** Brings a section or the scene into view. */
  reveal(target: { sectionId: string } | 'scene' | { step: number }): void;
  /** Moves a section one place, in the order of the device on screen. */
  shift(sectionId: string, dir: -1 | 1): void;
  /** Goes to the next round zoom. */
  zoomBy(dir: -1 | 1): void;
  zoomTo(zoom: Zoom): void;
  /** What dragging an object of the 3D does. */
  setMode(mode: ToolMode): void;
  /**
   * Moves the selected object or placed text the way the arrow keys point, or changes its width.
   * False when there is nothing to move.
   */
  nudge(dx: number, dy: number, how: { far: boolean; size: boolean }): boolean;
  /**
   * Shows where a section dragged in from outside would land. Returns its index, or null when the
   * pointer is not over the page. Call it without a point to take the line away.
   */
  place(point?: { x: number; y: number }): number | null;
}

/** Zoom of the canvas: fitted to the space, or a fixed factor. */
export type Zoom = 'fit' | number;

export interface StudioValue {
  backend: StudioBackend;
  canEdit: boolean;
  ai: boolean;
  canManageBrand: boolean;
  brandLocked: boolean;
  setBrandLocked: Dispatch<SetStateAction<boolean>>;
  extensions: StudioExtension[];
  illustrative: ReadonlySet<string>;
  stills?: (scene: Scene) => Stills | null;
  store: EditorStore;

  /* ---- editing: every change goes through one of these ---- */
  /** One finished action, saved as one revision. */
  commit(ops: EditOp[], summary?: string): boolean;
  /** Same, for edits built from the source document that carry their translations along. */
  commitSource(ops: EditOp[], summary?: string): boolean;
  /** Shows a change while a pointer is down. Null takes it away. */
  preview(ops: EditOp[] | null): boolean;
  /** Typing, arrow keys and sliders: shown at once, saved after a pause or when `done`. */
  type(key: string, ops: EditOp[], options?: { summary?: string; done?: boolean }): boolean;
  /** What is being typed becomes a change now, without waiting for the pause. */
  finish(): void;

  /* ---- what is shown ---- */
  pageId: string;
  openPage(id: string): void;
  selection: Selection;
  select(next: Selection): void;
  device: Device;
  setDevice(d: Device): void;
  /** The language on the canvas. The language of the workspace is a separate setting. */
  lang: SiteLang;
  setLang(l: SiteLang): void;
  translating: boolean;
  sceneScope: 'all' | 'lang';
  setSceneScope(s: 'all' | 'lang'): void;
  zoom: Zoom;
  setZoom(z: Zoom): void;
  /** The factor the canvas is drawn at. */
  scale: number;
  setScale(s: number): void;
  /** Step of a scroll story that is on screen. */
  step: number;
  setStep(n: number): void;
  playing: boolean;
  setPlaying(on: boolean): void;
  /** Puts all of the view back to how it began. The work stays. */
  settle(): void;
  /** Counts how often that happened. What was open or half done in the view belongs to one round. */
  round: number;

  /* ---- panels ---- */
  narrow: boolean;
  panel: PanelKey | null;
  openPanel(key: PanelKey | null): void;
  /** Where the add panel puts the next section. Null: after the selected one. */
  insertAt: number | null;
  setInsertAt(i: number | null): void;
  inspector: boolean;
  setInspector(open: boolean): void;

  /** AI suggestion shown on the canvas instead of the document. */
  suggestion: EditOp[] | null;
  setSuggestion(ops: EditOp[] | null): void;
  /** The site that the AI is making, shown on the canvas as far as it is. */
  growing: SiteDocument | null;
  setGrowing(document: SiteDocument | null): void;

  notices: Notice[];
  say(notice: Omit<Notice, 'id'>): void;
  dismiss(id: number): void;
  /**
   * Says why something failed. If there is a dialog that helps, it opens instead. `text` puts the
   * reason into a sentence of its own.
   */
  fail(error: unknown, text?: (reason: string) => string): void;
  /** Opens the dialog about a higher plan, or about an account. False when neither is the reason. */
  offer(error: unknown): boolean;
  /** Who shows these dialogs. */
  offers: RefObject<((error: unknown) => boolean) | null>;
  /** Counts the changes of the plan while the studio is open. */
  planChanges: number;
  planChanged(): void;

  /** The element that holds the whole studio. */
  root: RefObject<HTMLDivElement | null>;
  embed: Embedding | null;
  /** False while the page around only shows the studio. */
  active: boolean;
  attention: Attention;

  engine: RefObject<SceneEngine | null>;
  canvas: RefObject<CanvasApi | null>;
}

export interface DocValue {
  state: EditorState;
  /** The source document. */
  source: SiteDocument;
  /** The document in the language on the canvas. */
  doc: SiteDocument;
  page: Page;
}

const Ctx = createContext<StudioValue | null>(null);
const Doc = createContext<DocValue | null>(null);

export function useStudio(): StudioValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('StudioProvider is missing');
  return v;
}
/** The document. A component that uses it draws again with every edit. */
export function useDoc(): DocValue {
  const v = useContext(Doc);
  if (!v) throw new Error('StudioProvider is missing');
  return v;
}

const NARROW = '(max-width: 900px)';
/** With both sides open in less than this, the page would be too small to work on. */
const ROOMY = 1200;

export function StudioProvider({ children, ...props }: StudioProps & { children: ReactNode }) {
  const t = useT();
  const { backend, canEdit, ai, initial } = props;
  const embed = props.embed ?? null;
  const active = embed?.active ?? true;
  const root = useRef<HTMLDivElement>(null);
  const attention = useAttention(root, embed);

  /* ---- notices ---- */
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextNotice = useRef(1);
  const dismiss = useCallback(
    (id: number) => setNotices((list) => list.filter((n) => n.id !== id)),
    [],
  );
  const say = useCallback((n: Omit<Notice, 'id'>) => {
    const id = nextNotice.current++;
    // The same message twice would only look like a stutter
    setNotices((list) => [...list.filter((x) => x.text !== n.text).slice(-2), { ...n, id }]);
  }, []);

  const [planChanges, setPlanChanges] = useState(0);
  const planChanged = useCallback(() => setPlanChanges((n) => n + 1), []);
  const offers = useRef<((error: unknown) => boolean) | null>(null);
  const offer = useCallback((e: unknown) => offers.current?.(e) ?? false, []);
  const fail = useCallback(
    (e: unknown, text: (reason: string) => string = (reason) => reason) => {
      if (offer(e)) return;
      const reason = e instanceof ApiError ? e.message : t('common.unexpectedError');
      say({ tone: 'error', text: text(reason) });
    },
    [offer, say, t],
  );

  /* ---- the document ---- */
  const onEvent = useRef<(e: EditorEvent) => void>(() => {});
  const [store] = useState(
    () => backend.open?.(initial) ?? new EditorStore(backend.editor, initial),
  );
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  useEffect(() => {
    onEvent.current = (e) => {
      switch (e.type) {
        case 'invalid':
          return say({ tone: 'error', text: refusal(e.error, t) ?? t('canvas.save.invalid') });
        case 'refused':
          if (offer(e.error)) return;
          return say({ tone: 'error', text: t('canvas.save.refused', { reason: e.message }) });
        case 'merged':
          return say({ tone: 'ok', text: t('canvas.save.merged') });
        case 'mergedPartly':
          return say({ tone: 'error', text: t('canvas.save.mergedPartly') });
        case 'reloaded':
          return say({ tone: 'ok', text: t('canvas.save.reloaded', { number: e.number }) });
        case 'undone':
          return say({ tone: 'ok', text: t('canvas.save.undone', { number: e.number }) });
        case 'restored':
          return say({ tone: 'ok', text: t('canvas.save.restored', { number: e.number }) });
        case 'nothingToUndo':
          return say({ tone: 'info', text: t('canvas.save.nothingToUndo') });
        case 'unsaved':
          return say({ tone: 'error', text: t('canvas.save.unsaved') });
        case 'undoOverlap':
          return say({
            tone: 'error',
            text: t('canvas.save.undoOverlap'),
            action: { label: t('canvas.save.undoAnyway'), run: e.force },
          });
      }
    };
  }, [say, t, offer]);
  const told = useRef(false);
  useEffect(() => {
    // The draft of an earlier visit may have been an old one. What is on the screen no longer is
    const own = initial.revision.id === store.get().head.id;
    if (initial.migratedFrom === null || told.current || !own) return;
    told.current = true;
    say({ tone: 'info', text: t('canvas.save.migrated') });
  }, [initial, store, say, t]);
  useEffect(() => {
    const deaf = store.hear((e) => onEvent.current(e));
    void store.catchUp();
    return deaf;
  }, [store]);
  const canvas = useRef<CanvasApi | null>(null);
  const finish = useCallback(() => {
    canvas.current?.saveText();
    store.finish();
  }, [store]);
  // The studio may also go away under the typing: the browser's Back takes the focus from nothing
  useLayoutEffect(() => finish, [finish]);
  const embedded = !!embed;
  useEffect(() => {
    // A phone may close the page in the background without another word
    const hide = () => {
      if (document.visibilityState === 'hidden') finish();
    };
    const close = (e: BeforeUnloadEvent) => {
      finish();
      const lost = unsaved(store) || backend.keeping?.get() === 'failed';
      if (lost && !embedded) e.preventDefault();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('beforeunload', close);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('beforeunload', close);
    };
  }, [store, backend, embedded, finish]);

  /* ---- what is shown ---- */
  const source = state.doc;
  const fallbackLang = defaultLang(source);
  const [wantedLang, setWantedLang] = useState<SiteLang>(props.startLang ?? fallbackLang);
  const lang = siteLangs(source).includes(wantedLang) ? wantedLang : fallbackLang;
  const translating = lang !== fallbackLang;
  const [sceneScope, setSceneScope] = useState<'all' | 'lang'>('all');
  const [wantedPage, setWantedPage] = useState(source.pages[0]!.id);
  const [picked, setPicked] = useState<Selection>(null);
  const [device, setDeviceState] = useState<Device>('desktop');
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [scale, setScale] = useState(1);
  const [step, setStep] = useState(0);
  const [playing, setPlayingState] = useState(false);
  const [narrow, setNarrow] = useState(false);
  // One goes on by saying what to change. Without the AI, somebody who started from an empty page wants something on it
  const [panel, setPanel] = useState<PanelKey | null>(
    () =>
      props.startPanel ??
      (canEdit && ai
        ? 'ai'
        : canEdit && state.head.number <= 1 && isBlank(source)
          ? 'add'
          : 'layers'),
  );
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const [inspector, setInspectorState] = useState(true);
  const [suggestion, setSuggestion] = useState<EditOp[] | null>(null);
  const [growing, setGrowing] = useState<SiteDocument | null>(null);
  const [brandLocked, setBrandLocked] = useState(!!props.brandLocked);
  const engine = useRef<SceneEngine | null>(null);

  // Keeping what did not change identical spares the canvas and the layers from drawing it again
  const lastDoc = useRef<SiteDocument | null>(null);
  const doc = useMemo(() => {
    const next = localizeDocument(source, lang);
    return (lastDoc.current =
      next === source || !lastDoc.current ? next : share(lastDoc.current, next));
  }, [source, lang]);
  const page = doc.pages.find((p) => p.id === wantedPage) ?? doc.pages[0]!;
  // Nothing is selected while the page is tried out. Coming back leads to where the work was
  const selection = !playing && stillThere(picked, page) ? picked : null;

  const select = useCallback(
    (next: Selection) => {
      store.finish();
      setPicked(next);
    },
    [store],
  );
  const openPage = useCallback(
    (id: string) => {
      store.finish();
      setWantedPage(id);
      setPicked(null);
      setStep(0);
      setInsertAt(null);
    },
    [store],
  );
  const setLang = useCallback(
    (l: SiteLang) => {
      store.finish();
      setWantedLang(l);
    },
    [store],
  );
  const setDevice = useCallback(
    (d: Device) => {
      store.finish();
      setDeviceState(d);
    },
    [store],
  );
  const setPlaying = useCallback(
    (on: boolean) => {
      store.finish();
      setPlayingState(on);
    },
    [store],
  );

  /* ---- panels: on a narrow screen one at a time ---- */
  const openPanel = useCallback(
    (key: PanelKey | null) => {
      setPanel(key);
      if (key !== 'add') setInsertAt(null);
      if (key && narrow) setInspectorState(false);
    },
    [narrow],
  );
  const setInspector = useCallback(
    (open: boolean) => {
      setInspectorState(open);
      if (open && narrow) setPanel(null);
    },
    [narrow],
  );
  const arrange = useCallback((small: boolean) => {
    setNarrow(small);
    setInspectorState(!small);
    if (small) {
      setPanel(null);
      setDeviceState('mobile');
    }
  }, []);
  useEffect(() => {
    if (embedded) return;
    const mq = window.matchMedia(NARROW);
    const apply = () => arrange(mq.matches);
    if (mq.matches) apply();
    else if (window.innerWidth < ROOMY) setPanel(null);
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [embedded, arrange]);
  useOwnWidth(root, embedded, ({ narrow: small, width, first }) => {
    if (small || !first) arrange(small);
    else if (width < ROOMY) setPanel(null);
    if (!small && !first) setDeviceState('desktop');
  });
  const [round, setRound] = useState(0);
  const { startLang, startPanel } = props;
  const settle = useCallback(() => {
    const at = document.activeElement;
    // What is being typed counts as done
    if (at instanceof HTMLElement && root.current?.contains(at)) at.blur();
    const site = store.get().doc;
    openPage(site.pages[0]!.id);
    setWantedLang(startLang ?? defaultLang(site));
    setSceneScope('all');
    setZoom('fit');
    setPlayingState(false);
    setSuggestion(null);
    setNotices([]);
    setDeviceState(narrow ? 'mobile' : 'desktop');
    setPanel(narrow || root.current!.clientWidth < ROOMY ? null : (startPanel ?? 'layers'));
    setInspectorState(!narrow);
    setRound((n) => n + 1);
  }, [store, openPage, narrow, startLang, startPanel]);
  const conflict = !!state.conflict;
  useEffect(() => {
    // The question of what to do about a conflict must not be hidden behind a sheet
    if (conflict && narrow) {
      setPanel(null);
      setInspectorState(false);
    }
  }, [conflict, narrow]);

  /* ---- editing ---- */
  const route = useCallback(
    (ops: EditOp[], key?: string) => routeEdit(store.latest(key), lang, ops, sceneScope),
    [store, lang, sceneScope],
  );
  const commit = useCallback(
    (ops: EditOp[], summary?: string) => {
      if (!canEdit) return false;
      const r = route(ops);
      if (r.kind === 'invalid') {
        say(
          r.shared
            ? {
                tone: 'info',
                text: t('canvas.save.sharedOnly'),
                action: {
                  label: t('inspector.scene.scopeAll'),
                  run: () => setSceneScope('all'),
                },
              }
            : { tone: 'error', text: refusal(r.error, t) ?? t('canvas.save.invalidHere') },
        );
        return false;
      }
      // Nothing to save: only what was shown meanwhile has to go
      if (!r.ops.length) return store.preview(null);
      const ok = store.commit(r.ops, summary);
      if (ok && translating && r.kind === 'base')
        say({ tone: 'info', text: t('canvas.save.shared') });
      return ok;
    },
    [canEdit, store, route, say, t, translating],
  );
  const commitSource = useCallback(
    (ops: EditOp[], summary?: string) => canEdit && store.commit(ops, summary),
    [canEdit, store],
  );
  const preview = useCallback(
    (ops: EditOp[] | null) => {
      if (!canEdit) return false;
      if (!ops) return store.preview(null);
      const r = route(ops);
      return r.kind !== 'invalid' && store.preview(r.ops.length ? r.ops : null);
    },
    [canEdit, store, route],
  );
  const type = useCallback(
    (key: string, ops: EditOp[], o: { summary?: string; done?: boolean } = {}) => {
      if (!canEdit) return false;
      const r = route(ops, key);
      if (r.kind === 'invalid') return false;
      // Typed back to what it was
      if (!r.ops.length) store.cancel();
      const ok = !r.ops.length || store.type(key, r.ops, o.summary);
      if (o.done) store.finish();
      return ok;
    },
    [canEdit, store, route],
  );

  const illustrative = useMemo(
    () => new Set(props.illustrativeAssetIds),
    [props.illustrativeAssetIds],
  );
  const { extensions, stills } = props;
  const canManageBrand = !!props.canManageBrand;
  const pageId = page.id;

  const value = useMemo<StudioValue>(
    () => ({
      backend,
      canEdit,
      ai,
      canManageBrand,
      brandLocked,
      setBrandLocked,
      extensions,
      illustrative,
      stills,
      store,
      commit,
      commitSource,
      preview,
      type,
      finish,
      pageId,
      openPage,
      selection,
      select,
      device,
      setDevice,
      lang,
      setLang,
      translating,
      sceneScope,
      setSceneScope,
      zoom,
      setZoom,
      scale,
      setScale,
      step,
      setStep,
      playing,
      setPlaying,
      settle,
      round,
      narrow,
      panel,
      openPanel,
      insertAt,
      setInsertAt,
      inspector,
      setInspector,
      suggestion,
      setSuggestion,
      growing,
      setGrowing,
      notices,
      say,
      dismiss,
      fail,
      offer,
      offers,
      planChanges,
      planChanged,
      root,
      embed,
      active,
      attention,
      engine,
      canvas,
    }),
    [
      backend,
      canEdit,
      ai,
      canManageBrand,
      brandLocked,
      extensions,
      illustrative,
      stills,
      store,
      commit,
      commitSource,
      preview,
      type,
      finish,
      pageId,
      openPage,
      selection,
      select,
      device,
      setDevice,
      lang,
      setLang,
      translating,
      sceneScope,
      zoom,
      scale,
      step,
      playing,
      setPlaying,
      settle,
      round,
      narrow,
      panel,
      openPanel,
      insertAt,
      inspector,
      setInspector,
      suggestion,
      growing,
      notices,
      say,
      dismiss,
      fail,
      offer,
      planChanges,
      planChanged,
      embed,
      active,
      attention,
    ],
  );
  const docValue = useMemo(() => ({ state, source, doc, page }), [state, source, doc, page]);
  return (
    <Ctx.Provider value={value}>
      <Doc.Provider value={docValue}>{children}</Doc.Provider>
    </Ctx.Provider>
  );
}
