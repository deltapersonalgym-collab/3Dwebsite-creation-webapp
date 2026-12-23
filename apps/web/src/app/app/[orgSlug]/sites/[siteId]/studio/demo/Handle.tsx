'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { AssetRef } from '@mirai/site-schema';
import type { SceneEngine } from '@/site-renderer/scene/engine';
import { useStudio } from '../context';
import type { Device, Selection } from '../model';
import type { ToolMode } from '../scene/SceneTool';
import type { EditorStore } from '../store';
import { firstPicture } from './drawn';
import type { Keeper } from './keeper';

/** What the page around an embedded studio can do with it. */
export interface DemoHandle {
  store: EditorStore;
  /** Address of a picture or a model that the site uses. */
  assetUrl(ref: AssetRef): string | null;
  /** The 3D on the canvas. Ask again each time: another page or device has another one. */
  engine(): SceneEngine | null;
  /** For example `{ kind: 'object', objectId }`, or null. */
  select(selection: Selection): void;
  setDevice(device: Device): void;
  /** What dragging the selected object on the canvas does. */
  setMode(mode: ToolMode): void;
  /**
   * Puts the view back to how it began: the first page in its first language, on a computer, fitted
   * and at its top, with nothing selected, tried out or open. The work stays. The frame box is right
   * as soon as this returns. The promise waits until the page is drawn again: after another page or
   * device, its 3D starts anew. Not for use inside an effect.
   */
  settle(): Promise<void>;
  /**
   * Stores the site in this browser, from where a new account takes it over. The page can go on to
   * the sign-up when it is done. There is nothing to store while the site is as it began. False if
   * this browser cannot store it.
   */
  keep(): Promise<boolean>;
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

/** Lets the page around take part. */
export function Handle({
  keeper,
  onReady,
}: {
  keeper: Keeper;
  onReady?: (handle: DemoHandle) => void;
}) {
  const s = useStudio();
  const { root } = s;
  const now = useRef({ s, onReady });
  useEffect(() => {
    now.current = { s, onReady };
  });

  const listeners = useRef(new Set<() => void>());
  const gone = useRef(new AbortController());
  const last = useRef('');
  const told = useCallback(() => {
    const box = JSON.stringify(frameBoxOf(root.current));
    if (box === last.current) return;
    last.current = box;
    listeners.current.forEach((l) => l());
  }, [root]);
  const [handle] = useState<DemoHandle>(() => ({
    store: s.store,
    assetUrl: (ref) => s.backend.files.url(ref),
    engine: () => now.current.s.engine.current,
    select: (selection) => now.current.s.select(selection),
    setDevice: (device) => now.current.s.setDevice(device),
    setMode: (mode) => now.current.s.canvas.current?.setMode(mode),
    settle: async () => {
      flushSync(() => now.current.s.settle());
      told();
      if (root.current) await firstPicture(root.current, gone.current.signal).catch(() => {});
    },
    keep: async () => {
      now.current.s.canvas.current?.saveText();
      await s.store.flush();
      return !keeper.changed || keeper.keep();
    },
    frameBox: () => frameBoxOf(root.current),
    onLayout: (changed) => {
      listeners.current.add(changed);
      return () => void listeners.current.delete(changed);
    },
  }));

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
    const mine = (gone.current = new AbortController());
    firstPicture(el, mine.signal).then(
      () => now.current.onReady?.(handle),
      () => {},
    );
    return () => mine.abort();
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
