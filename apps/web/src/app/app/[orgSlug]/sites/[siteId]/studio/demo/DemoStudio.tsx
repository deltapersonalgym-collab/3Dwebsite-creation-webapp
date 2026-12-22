'use client';

import { deepEqual, type SiteDocument, type SiteLang } from '@mirai/site-schema';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import type { Translate } from '@/i18n/t';
import type { SceneEngine } from '@/site-renderer/scene/engine';
import type { Stills } from '@/site-renderer/scene/stills';
import '@/site-renderer/site.css';
import { StudioProvider, useStudio } from '../context';
import type { ScreenSize } from '../embed';
import type { Device, Selection } from '../model';
import { Shell } from '../Shell';
import type { EditorStore } from '../store';
import { AccountOffer } from './AccountOffer';
import { DemoBackend } from './demo-backend';
import { firstPicture } from './drawn';
import { firstRevision, LocalEditor, type RevisionWords } from './local-editor';
import { LocalFiles } from './local-files';

/** What the page around an embedded studio can do with it. */
export interface DemoHandle {
  store: EditorStore;
  /** The 3D on the canvas. Ask again each time: another page or device has another one. */
  engine(): SceneEngine | null;
  /** For example `{ kind: 'object', objectId }`, or null. */
  select(selection: Selection): void;
  setDevice(device: Device): void;
  /**
   * The page on the canvas (`.vx-frame`), in CSS pixels of the studio itself, whatever transform an
   * ancestor has.
   */
  frameBox(): FrameBox;
  /** Calls back after the frame box has changed, before the browser paints. */
  onLayout(changed: () => void): () => void;
}
export interface FrameBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DemoStudioProps {
  /** The site to start with. Later values are ignored: from then on it is the visitor's. */
  document: SiteDocument;
  /** Language of the site to show first. The interface follows the page (I18nProvider). */
  lang?: SiteLang;
  /** Fills its container instead of the window, and leaves the page around alone. */
  embedded?: boolean;
  /**
   * False while the page around only shows the studio: everything in it is inert, and its 3D moves
   * as on the published page. Only for `embedded`.
   */
  active?: boolean;
  /** Window of the visitor. A computer page is laid out for it. Only for `embedded`. */
  screen?: ScreenSize;
  /** Pictures of the 3D in the document, by scene. They are shown until the 3D runs. */
  stills?: Record<string, Stills>;
  /** Called once, when the page on the canvas has really been drawn, with its 3D. */
  onReady?: (handle: DemoHandle) => void;
}

/** The limit of an upload, where nobody says otherwise (UPLOAD_MAX_BYTES in server/config.ts). */
const MAX_FILE = 50 * 1024 * 1024;
const NONE: never[] = [];

/**
 * The studio without an account and without a server. It is the studio of the product: only what
 * lies behind it (demo-backend.ts) is different.
 */
export function DemoStudio({
  document: site,
  lang,
  embedded = false,
  active = true,
  screen,
  stills,
  onReady,
}: DemoStudioProps) {
  const t = useT();
  const labels = useLabels();
  const [backend] = useState(() => {
    const words = wordsOf(t, labels);
    return new DemoBackend({
      editor: new LocalEditor([firstRevision(site, words.created)], words),
      files: new LocalFiles([], {
        max: MAX_FILE,
        problem: (e) => t(`errors.${e.code}`, e.params),
      }),
      keeping: { get: () => 'idle', subscribe: () => () => {} },
      home: null,
      setLocale: null,
    });
  });
  const [initial] = useState(() => backend.editor.start);
  // React mounts everything twice in development. Pictures on the page keep their address over that
  const closing = useRef(0);
  useEffect(() => {
    clearTimeout(closing.current);
    return () => {
      closing.current = window.setTimeout(() => backend.files.close());
    };
  }, [backend]);

  const [width, height] = [screen?.width, screen?.height];
  const embed = useMemo(
    () =>
      embedded ? { active, screen: width && height ? { width, height } : undefined } : undefined,
    [embedded, active, width, height],
  );
  const picture = useCallback(
    (scene: { id: string }) => {
      const first = site.pages.find((p) => p.scene?.id === scene.id)?.scene;
      // A picture of what the scene no longer is would jump when the 3D takes over
      return first && deepEqual(first, scene) ? (stills?.[scene.id] ?? null) : null;
    },
    [site, stills],
  );
  return (
    <StudioProvider
      backend={backend}
      canEdit
      canManageBrand
      initial={initial}
      startLang={lang}
      startPanel="layers"
      illustrativeAssetIds={NONE}
      extensions={NONE}
      stills={stills && picture}
      embed={embed}
    >
      <Shell />
      <AccountOffer />
      <Handle onReady={onReady} />
    </StudioProvider>
  );
}

const wordsOf = (t: Translate, labels: ReturnType<typeof useLabels>): RevisionWords => ({
  created: t('demo.revision.created'),
  changes: (list) => list.map(labels.change).join(t('demo.revision.and')),
  undo: (number) => t('demo.revision.undo', { number }),
  restore: (number) => t('demo.revision.restore', { number }),
  error: (code) => (code === 'not_undoable' ? t('demo.revision.notUndoable') : t(`errors.${code}`)),
});

/** Lets the page around take part. */
function Handle({ onReady }: { onReady?: (handle: DemoHandle) => void }) {
  const s = useStudio();
  const { root } = s;
  const now = useRef({ s, onReady });
  useEffect(() => {
    now.current = { s, onReady };
  });

  const listeners = useRef(new Set<() => void>());
  const [handle] = useState<DemoHandle>(() => ({
    store: s.store,
    engine: () => now.current.s.engine.current,
    select: (selection) => now.current.s.select(selection),
    setDevice: (device) => now.current.s.setDevice(device),
    frameBox: () => frameBoxOf(root.current),
    onLayout: (changed) => {
      listeners.current.add(changed);
      return () => void listeners.current.delete(changed);
    },
  }));

  const last = useRef('');
  const told = useCallback(() => {
    const box = JSON.stringify(frameBoxOf(root.current));
    if (box === last.current) return;
    last.current = box;
    listeners.current.forEach((l) => l());
  }, [root]);
  // Resizing covers all of it: the window, the panels that make room, the zoom, the device
  const seen = useRef<{ observer: ResizeObserver; frame: Element | null } | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const observer = new ResizeObserver(told);
    for (const part of [el, ...el.querySelectorAll('.vx-stage, .vx-view')]) observer.observe(part);
    seen.current = { observer, frame: null };
    return () => {
      observer.disconnect();
      seen.current = null;
    };
  }, [root, told]);
  useLayoutEffect(() => {
    // The frame is there as soon as the canvas knows how much room it has
    const frame = root.current?.querySelector('.vx-frame') ?? null;
    if (seen.current && frame && frame !== seen.current.frame) {
      seen.current.frame = frame;
      seen.current.observer.observe(frame);
    }
    told();
  });

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const gone = new AbortController();
    firstPicture(el, gone.signal).then(
      () => now.current.onReady?.(handle),
      () => {},
    );
    return () => gone.abort();
  }, [root, handle]);
  return null;
}

function frameBoxOf(root: HTMLElement | null): FrameBox {
  const frame = root?.querySelector('.vx-frame');
  if (!root || !frame) return { x: 0, y: 0, width: 0, height: 0 };
  const [r, f] = [root.getBoundingClientRect(), frame.getBoundingClientRect()];
  // How much the page around enlarges it
  const by = r.width / parseFloat(getComputedStyle(root).width) || 1;
  // Browsers lay out in 64ths of a pixel. What is finer comes from the division
  const px = (v: number) => Math.round((v / by) * 64) / 64;
  return {
    x: px(f.left - r.left),
    y: px(f.top - r.top),
    width: px(f.width),
    height: px(f.height),
  };
}
