'use client';

import type {
  EditOp,
  HeroOverlay,
  OverlayBox,
  Page,
  Section,
  SiteDocument,
} from '@mirai/site-schema';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { SitePage } from '@/site-renderer/SitePage';
import type { RenderContext } from '@/site-renderer/types';
import {
  fieldChanges,
  mobileOrder,
  readPath,
  textFieldsOf,
  type Device,
  type Selection,
} from './model';

/** 設計幅（端末別の構図はこの幅で決まる。枠が狭ければ縮小して表示する） */
export const DESIGN_WIDTH = { desktop: 1280, mobile: 390 } as const;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CanvasApi {
  /** 選んでいる文字を、キャンバスの上で書き換え始める */
  editSelected: () => void;
  /** 選んでいるボタンを、隣のボタンと入れ替える（キーボードの代替操作） */
  swapSelectedCta: () => void;
}

interface InlineEdit {
  sectionId: string;
  path: string;
  el: HTMLElement;
  original: string;
  multiline: boolean;
  required: boolean;
  box: Box;
  style: Record<string, string>;
  point?: { x: number; y: number };
}

type Drag =
  | {
      kind: 'section';
      sectionId: string;
      pointerId: number;
      startY: number;
      active: boolean;
      /** 挿入位置（見た目の並びで何番目の前か） */
      gap: number | null;
      line: Box | null;
      ghost: Box | null;
    }
  | {
      kind: 'cta';
      sectionId: string;
      path: string;
      pointerId: number;
      startX: number;
      startY: number;
      active: boolean;
      /** 入れ替える相手のボタン（null は動かさない） */
      swapWith: string | null;
      line: Box | null;
    }
  | {
      kind: 'overlay';
      sectionId: string;
      overlayId: string;
      mode: 'move' | 'resize';
      pointerId: number;
      startX: number;
      startY: number;
      start: OverlayBox;
      box: OverlayBox;
      active: boolean;
      /** そろえの線（領域の端・中央・ほかの重ね要素の端） */
      guides: Box[];
      /** 動かしている重ね要素の今の枠（縮小しない座標） */
      rect: Box | null;
      line: null;
    };

/** 重ね要素の文字のパス（props.overlays[<id>].text） */
const OVERLAY_PATH = /^props\.overlays\[([^\]]+)\]\.text$/;
/** そろえに吸い付く距離（領域に対する%） */
const SNAP = 1.5;
const round1 = (n: number) => Math.round(n * 10) / 10;

const COPY_STYLES = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'color',
  'text-align',
  'text-transform',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'background-color',
  'border-radius',
  'display',
  'align-items',
  'justify-content',
  'font-feature-settings',
  'word-break',
  'line-break',
] as const;

const ACTIVE_CTA = /^props\.(primaryCta|secondaryCta|primary|secondary)$/;

function sectionLabelKey(type: Section['type']) {
  return `studio.section.${type}` as const;
}

export const Canvas = forwardRef<
  CanvasApi,
  {
    doc: SiteDocument;
    page: Page;
    device: Device;
    renderCtx: RenderContext;
    selection: Selection;
    onSelect: (sel: Selection) => void;
    readOnly: boolean;
    commit: (ops: EditOp[], summary?: string) => Promise<boolean>;
    onAskAi: () => void;
    onNavigatePage: (pageId: string) => void;
    onRemoveSection: (sectionId: string) => void;
    onMoveSection: (sectionId: string, dir: -1 | 1) => void;
    /** AIの提案を表示中（手で編集させない） */
    previewing: boolean;
  }
>(function Canvas(props, ref) {
  const t = useT();
  const { page, device, selection, readOnly } = props;
  const frameRef = useRef<HTMLDivElement>(null);
  const scalerRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const [frameW, setFrameW] = useState(0);
  const [pageH, setPageH] = useState(0);
  const [selBox, setSelBox] = useState<Box | null>(null);
  const [hoverBox, setHoverBox] = useState<Box | null>(null);
  const [edit, setEdit] = useState<InlineEdit | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const downAt = useRef<{ x: number; y: number } | null>(null);
  const composing = useRef(false);
  const lastSaved = useRef('');
  const autosave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelled = useRef(false);

  const designWidth = DESIGN_WIDTH[device];
  const scale = frameW > 0 ? Math.min(1, (frameW - 48) / designWidth) : 1;
  const locked = readOnly || props.previewing;

  // 枠の幅とページの高さを監視する（縮小率・選択枠の位置の計算に使う）
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const pg = pageRef.current;
    if (!frame || !pg) return;
    const ro = new ResizeObserver(() => {
      setFrameW(frame.clientWidth);
      setPageH(pg.offsetHeight);
    });
    ro.observe(frame);
    ro.observe(pg);
    return () => ro.disconnect();
  }, []);

  const boxOf = useCallback((el: Element | null): Box | null => {
    const scaler = scalerRef.current;
    if (!el || !scaler) return null;
    const r = el.getBoundingClientRect();
    const s = scaler.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    return { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height };
  }, []);

  /** 選択を表す DOM の要素 */
  const elementOf = useCallback((sel: Selection): HTMLElement | null => {
    const root = pageRef.current;
    if (!root || !sel) return null;
    if (sel.kind === 'scene') return root.querySelector('.site-scene');
    if (sel.kind === 'page') return root.querySelector('.site-root');
    const sec = root.querySelector<HTMLElement>(`section[id="${sel.sectionId}"]`);
    if (!sec || sel.kind === 'section') return sec;
    return (
      sec.querySelector<HTMLElement>(`[data-vx-cta="${sel.path}"]`) ??
      sec.querySelector<HTMLElement>(`[data-vx-path="${sel.path}"]`)
    );
  }, []);

  // 選択の枠を、文書・選択・端末・縮小率が変わるたびに測り直す
  useLayoutEffect(() => {
    setSelBox(boxOf(elementOf(selection)));
  }, [selection, props.doc, device, scale, pageH, frameW, boxOf, elementOf, page.id]);

  // ページを切り替えたら先頭へ
  useEffect(() => {
    frameRef.current?.scrollTo({ top: 0 });
  }, [page.id, device]);

  /** クリックした位置の要素から選択を決める（いちばん内側の文字・ボタン → セクション → 3D → ページ） */
  const selectionAt = (target: HTMLElement): Selection => {
    const sec = target.closest<HTMLElement>('section[data-vx-section]');
    const scene = target.closest('.site-scene');
    if (scene && !sec) return { kind: 'scene' };
    if (sec) {
      const cta = target.closest<HTMLElement>('[data-vx-cta]');
      if (cta && sec.contains(cta))
        return { kind: 'element', sectionId: sec.id, path: cta.dataset.vxCta! };
      const txt = target.closest<HTMLElement>('[data-vx-path]');
      if (txt && sec.contains(txt))
        return { kind: 'element', sectionId: sec.id, path: txt.dataset.vxPath! };
      return { kind: 'section', sectionId: sec.id };
    }
    return { kind: 'page' };
  };

  // ------------------------------------------------------------------
  // 文字をキャンバスの上で直接書き換える（日本語・韓国語の変換中の Enter は確定として扱わない）
  // ------------------------------------------------------------------
  const startEdit = useCallback(
    (sectionId: string, path: string, point?: { x: number; y: number }) => {
      if (locked) return;
      const root = pageRef.current;
      const sec = root?.querySelector<HTMLElement>(`section[id="${sectionId}"]`);
      const section = props.page.sections.find((s) => s.id === sectionId);
      if (!sec || !section || !root) return;
      // ボタンは文言を書き換える
      const textPath = ACTIVE_CTA.test(path) ? `${path}.label` : path;
      const field = textFieldsOf(section).find((f) => f.path === textPath);
      const el = sec.querySelector<HTMLElement>(`[data-vx-path="${textPath}"]`);
      if (!field || !el) return;
      const value = readPath(section, textPath);
      const original = typeof value === 'string' ? value : '';
      const r = el.getBoundingClientRect();
      const pr = root.getBoundingClientRect();
      const box = {
        x: (r.left - pr.left) / scale,
        y: (r.top - pr.top) / scale,
        w: r.width / scale,
        h: r.height / scale,
      };
      const cs = getComputedStyle(el);
      const style: Record<string, string> = {};
      for (const k of COPY_STYLES) style[k] = cs.getPropertyValue(k);
      // 複数行の項目（段落のまとまり）は、最初の段落の書式を写す
      if (field.multiline) {
        const p = el.querySelector('p') ?? el;
        const ps = getComputedStyle(p);
        for (const k of ['font-family', 'font-size', 'line-height', 'color'] as const)
          style[k] = ps.getPropertyValue(k);
      }
      if (style['background-color'] === 'rgba(0, 0, 0, 0)') {
        const bg = getComputedStyle(sec).backgroundColor;
        const rootBg = getComputedStyle(root.querySelector('.site-root') ?? root).backgroundColor;
        style['background-color'] = bg === 'rgba(0, 0, 0, 0)' ? rootBg : bg;
      }
      cancelled.current = false;
      lastSaved.current = original;
      el.style.visibility = 'hidden';
      setEdit({
        sectionId,
        path: textPath,
        el,
        original,
        multiline: field.multiline,
        required: field.required,
        box,
        style,
        point,
      });
      props.onSelect({ kind: 'element', sectionId, path });
    },
    [locked, props.page, scale],
  );

  useImperativeHandle(ref, () => ({
    editSelected: () => {
      if (selection?.kind === 'element') startEdit(selection.sectionId, selection.path);
    },
    swapSelectedCta: () => {
      if (selection?.kind !== 'element' || !ACTIVE_CTA.test(selection.path)) return;
      const other = otherCta(selection.sectionId, selection.path);
      if (other) void swapCtas(selection.sectionId, selection.path, other);
    },
  }));

  // 書き換えの枠を開いたら、文字を入れて、ダブルクリックした位置にカーソルを置く
  useLayoutEffect(() => {
    const ed = editorRef.current;
    if (!edit || !ed) return;
    ed.textContent = edit.original;
    ed.focus();
    const sel = window.getSelection();
    let placed = false;
    if (edit.point && 'caretRangeFromPoint' in document) {
      const range = document.caretRangeFromPoint(edit.point.x, edit.point.y);
      if (range && ed.contains(range.startContainer)) {
        sel?.removeAllRanges();
        sel?.addRange(range);
        placed = true;
      }
    }
    if (!placed) {
      const range = document.createRange();
      range.selectNodeContents(ed);
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  }, [edit?.el]);

  const readEditor = () => {
    const raw = editorRef.current?.innerText ?? '';
    const v = raw.replace(/\r/g, '');
    return edit?.multiline
      ? v.replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '')
      : v.replace(/\s*\n+\s*/g, ' ').trim();
  };

  const saveText = useCallback(
    async (value: string) => {
      if (!edit) return;
      const section = props.page.sections.find((s) => s.id === edit.sectionId);
      if (!section) return;
      const { changes, unset } = fieldChanges(section, edit.path, value);
      if (Object.keys(changes).length === 0 && !unset?.length) return;
      const field = textFieldsOf(section).find((f) => f.path === edit.path);
      lastSaved.current = value;
      await props.commit(
        [
          {
            op: 'update_section',
            pageId: props.page.id,
            sectionId: edit.sectionId,
            changes,
            unset,
          },
        ],
        t('studio.summary.text', {
          field: field ? t(field.label) : edit.path,
          section: t(sectionLabelKey(section.type)),
        }),
      );
    },
    [edit, props.page, props.commit, t],
  );

  const finishEdit = useCallback(
    (save: boolean) => {
      if (!edit) return;
      if (autosave.current) clearTimeout(autosave.current);
      const value = readEditor();
      const el = edit.el;
      setEdit(null);
      if (save && value !== lastSaved.current) {
        if (edit.required && !value) {
          // 必須の項目は空にしない（元の文に戻す）
        } else void saveText(value);
      }
      // 新しい文が描かれてから元の要素を見せる（古い文が一瞬見えないように）
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          el.style.visibility = '';
        }),
      );
    },
    [edit, saveText],
  );

  const onEditorInput = () => {
    if (composing.current) return;
    if (autosave.current) clearTimeout(autosave.current);
    // 入力が止まって3秒たったら保存する（変換中は保存しない）
    autosave.current = setTimeout(() => {
      if (composing.current || !edit) return;
      const v = readEditor();
      if (v !== lastSaved.current && !(edit.required && !v)) void saveText(v);
    }, 3000);
  };

  // ------------------------------------------------------------------
  // ドラッグ＆ドロップ（セクションの並べ替え・ボタンの入れ替え）
  // ------------------------------------------------------------------
  const visualSections = (): HTMLElement[] => {
    const root = pageRef.current;
    if (!root) return [];
    return [...root.querySelectorAll<HTMLElement>('section[data-vx-section]')]
      .filter((el) => el.offsetParent !== null)
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  };

  const startSectionDrag = (e: ReactPointerEvent, sectionId: string) => {
    if (locked) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({
      kind: 'section',
      sectionId,
      pointerId: e.pointerId,
      startY: e.clientY,
      active: false,
      gap: null,
      line: null,
      ghost: null,
    });
  };

  const startCtaDrag = (e: ReactPointerEvent, sectionId: string, path: string) => {
    if (locked) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({
      kind: 'cta',
      sectionId,
      path,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      swapWith: null,
      line: null,
    });
  };

  // ------------------------------------------------------------------
  // メインビジュアルの重ね要素：領域の中で動かす・幅を変える（PC とスマホは別の位置）
  // ドラッグ中は手元の表示だけを変え、離したときに1つの版として保存する
  // ------------------------------------------------------------------
  const overlayVars =
    device === 'mobile' ? (['--mx', '--my', '--mw'] as const) : (['--ox', '--oy', '--ow'] as const);
  const overlayOf = (sectionId: string, id: string): HeroOverlay | undefined => {
    const s = props.page.sections.find((x) => x.id === sectionId);
    return s?.type === 'hero' ? s.props.overlays?.find((o) => o.id === id) : undefined;
  };
  const boxForDevice = (o: HeroOverlay): OverlayBox =>
    device === 'mobile' ? (o.mobileBox ?? o.box) : o.box;
  const overlayEl = (sectionId: string, id: string) =>
    pageRef.current?.querySelector<HTMLElement>(
      `section[id="${sectionId}"] [data-vx-overlay="${id}"]`,
    ) ?? null;
  const paintOverlay = (el: HTMLElement, b: OverlayBox) => {
    el.style.setProperty(overlayVars[0], `${b.x}%`);
    el.style.setProperty(overlayVars[1], `${b.y}%`);
    el.style.setProperty(overlayVars[2], `${b.w}%`);
  };

  /** 領域の端・中央・ほかの重ね要素にそろえ、領域からはみ出さないようにする */
  const fitOverlay = (
    sectionId: string,
    id: string,
    b: OverlayBox,
    mode: 'move' | 'resize',
    /** キーボードで1%ずつ動かすときは吸い付けない（吸い付くと動かなくなる） */
    snap = true,
  ): { box: OverlayBox; guides: Box[] } => {
    const el = overlayEl(sectionId, id);
    const region = el?.closest<HTMLElement>('.site-hero');
    if (!el || !region) return { box: b, guides: [] };
    const rr = region.getBoundingClientRect();
    const hPct = (el.getBoundingClientRect().height / rr.height) * 100;
    const sec = props.page.sections.find((x) => x.id === sectionId);
    const others =
      sec?.type === 'hero'
        ? (sec.props.overlays ?? []).filter((o) => o.id !== id).map(boxForDevice)
        : [];
    let { x, y, w } = b;
    let gx: number | null = null;
    let gy: number | null = null;
    const nearest = (v: number, cands: [number, number][]) => {
      if (!snap) return null;
      let best: [number, number] | null = null;
      for (const c of cands)
        if (Math.abs(v - c[0]) <= SNAP && (!best || Math.abs(v - c[0]) < Math.abs(v - best[0])))
          best = c;
      return best;
    };
    if (mode === 'move') {
      const cx = nearest(x, [
        [0, 0],
        [50 - w / 2, 50],
        [100 - w, 100],
        ...others.flatMap((o): [number, number][] => [
          [o.x, o.x],
          [o.x + o.w - w, o.x + o.w],
          [o.x + o.w / 2 - w / 2, o.x + o.w / 2],
        ]),
      ]);
      if (cx) [x, gx] = cx;
      const cy = nearest(y, [
        [0, 0],
        [50 - hPct / 2, 50],
        [100 - hPct, 100],
        ...others.map((o): [number, number] => [o.y, o.y]),
      ]);
      if (cy) [y, gy] = cy;
    } else {
      const right = nearest(x + w, [
        [100, 100],
        [50, 50],
        ...others.flatMap((o): [number, number][] => [
          [o.x, o.x],
          [o.x + o.w, o.x + o.w],
        ]),
      ]);
      if (right) {
        w = right[0] - x;
        gx = right[1];
      }
    }
    if (mode === 'resize') {
      // 幅を変えるときは左端を動かさず、領域の右端で止める
      w = Math.min(Math.max(5, w), 100 - x);
    } else {
      w = Math.min(Math.max(5, w), 100);
      x = Math.min(Math.max(0, x), 100 - w);
    }
    y = Math.min(Math.max(0, y), Math.max(0, 100 - hPct));
    // 領域の端で止まったときも、その端の線を出す
    if (snap && gx === null) {
      if (x <= 0) gx = 0;
      else if (x + w >= 99.95) gx = 100;
    }
    if (snap && gy === null && mode === 'move') {
      if (y <= 0) gy = 0;
      else if (y + hPct >= 99.95) gy = 100;
    }
    const scaler = scalerRef.current!.getBoundingClientRect();
    const guides: Box[] = [];
    if (gx !== null)
      guides.push({
        x: rr.left - scaler.left + (gx / 100) * rr.width - 0.5,
        y: rr.top - scaler.top,
        w: 1,
        h: rr.height,
      });
    if (gy !== null)
      guides.push({
        x: rr.left - scaler.left,
        y: rr.top - scaler.top + (gy / 100) * rr.height - 0.5,
        w: rr.width,
        h: 1,
      });
    return { box: { x: round1(x), y: round1(y), w: round1(w) }, guides };
  };

  const startOverlayDrag = (
    e: ReactPointerEvent,
    sectionId: string,
    overlayId: string,
    mode: 'move' | 'resize',
  ) => {
    if (locked) return;
    const o = overlayOf(sectionId, overlayId);
    if (!o) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const start = boxForDevice(o);
    setDrag({
      kind: 'overlay',
      sectionId,
      overlayId,
      mode,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      start,
      box: start,
      active: false,
      guides: [],
      rect: null,
      line: null,
    });
  };

  const commitOverlay = async (
    sectionId: string,
    overlayId: string,
    start: OverlayBox,
    box: OverlayBox,
  ) => {
    if (start.x === box.x && start.y === box.y && start.w === box.w) return;
    const ok = await props.commit(
      [
        {
          op: 'set_overlay_box',
          pageId: props.page.id,
          sectionId,
          overlayId,
          device,
          box,
        },
      ],
      device === 'mobile' ? t('studio.summary.overlayMoveMobile') : t('studio.summary.overlayMove'),
    );
    // 保存できなかったときは元の位置に描き直す（React の表示は変わらないため）
    const el = overlayEl(sectionId, overlayId);
    if (!ok && el) paintOverlay(el, start);
  };

  /** キーボードの代替：矢印で1%（Shift で5%）、Alt＋左右で幅。続けて押した分は1つの版にまとめる */
  const kbd = useRef<{
    sectionId: string;
    overlayId: string;
    start: OverlayBox;
    box: OverlayBox;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const nudgeOverlay = (e: React.KeyboardEvent, sectionId: string, overlayId: string) => {
    if (locked) return;
    const dirs: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const d = dirs[e.key];
    if (!d) return;
    const o = overlayOf(sectionId, overlayId);
    if (!o) return;
    e.preventDefault();
    const step = e.shiftKey ? 5 : 1;
    const cur =
      kbd.current && kbd.current.overlayId === overlayId ? kbd.current.box : boxForDevice(o);
    const start =
      kbd.current && kbd.current.overlayId === overlayId ? kbd.current.start : boxForDevice(o);
    const raw = e.altKey
      ? { ...cur, w: cur.w + d[0] * step }
      : { ...cur, x: cur.x + d[0] * step, y: cur.y + d[1] * step };
    const { box } = fitOverlay(sectionId, overlayId, raw, e.altKey ? 'resize' : 'move', false);
    const el = overlayEl(sectionId, overlayId);
    if (el) paintOverlay(el, box);
    setSelBox(boxOf(el));
    if (kbd.current) clearTimeout(kbd.current.timer);
    kbd.current = {
      sectionId,
      overlayId,
      start,
      box,
      timer: setTimeout(() => {
        const k = kbd.current;
        kbd.current = null;
        if (k) void commitOverlay(k.sectionId, k.overlayId, k.start, k.box);
      }, 500),
    };
  };

  const onDragMove = (e: ReactPointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const scaler = scalerRef.current!.getBoundingClientRect();
    if (drag.kind === 'section') {
      const active = drag.active || Math.abs(e.clientY - drag.startY) > 4;
      if (!active) return;
      const list = visualSections();
      const others = list.filter((s) => s.id !== drag.sectionId);
      let gap = others.length;
      for (let i = 0; i < others.length; i++) {
        const r = others[i]!.getBoundingClientRect();
        if (e.clientY < r.top + r.height / 2) {
          gap = i;
          break;
        }
      }
      const before = others[gap - 1]?.getBoundingClientRect();
      const after = others[gap]?.getBoundingClientRect();
      const y = after ? after.top : before ? before.bottom : 0;
      const ref = after ?? before!;
      const dragged = list.find((s) => s.id === drag.sectionId)?.getBoundingClientRect();
      setDrag({
        ...drag,
        active: true,
        gap,
        line: ref ? { x: ref.left - scaler.left, y: y - scaler.top - 2, w: ref.width, h: 4 } : null,
        ghost: dragged
          ? {
              x: dragged.left - scaler.left,
              y: e.clientY - scaler.top - 20,
              w: dragged.width,
              h: 40,
            }
          : null,
      });
    } else if (drag.kind === 'overlay') {
      const active =
        drag.active || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 3;
      if (!active) return;
      const el = overlayEl(drag.sectionId, drag.overlayId);
      const region = el?.closest<HTMLElement>('.site-hero')?.getBoundingClientRect();
      if (!el || !region) return;
      const dx = ((e.clientX - drag.startX) / region.width) * 100;
      const dy = ((e.clientY - drag.startY) / region.height) * 100;
      const raw =
        drag.mode === 'move'
          ? { ...drag.start, x: drag.start.x + dx, y: drag.start.y + dy }
          : { ...drag.start, w: drag.start.w + dx };
      const { box, guides } = fitOverlay(drag.sectionId, drag.overlayId, raw, drag.mode);
      paintOverlay(el, box);
      setDrag({ ...drag, active: true, box, guides, rect: boxOf(el) });
    } else {
      const active =
        drag.active || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4;
      if (!active) return;
      const sec = pageRef.current?.querySelector(`section[id="${drag.sectionId}"]`);
      const own = sec?.querySelector<HTMLElement>(`[data-vx-cta="${drag.path}"]`);
      const group = own?.closest('[data-vx-actions]');
      const others = [...(group?.querySelectorAll<HTMLElement>('[data-vx-cta]') ?? [])].filter(
        (x) => x !== own,
      );
      let swapWith: string | null = null;
      let line: Box | null = null;
      for (const o of others) {
        const r = o.getBoundingClientRect();
        const ownR = own!.getBoundingClientRect();
        const crossed =
          ownR.left < r.left ? e.clientX > r.left + r.width / 2 : e.clientX < r.left + r.width / 2;
        const sameRow = Math.abs(ownR.top - r.top) < 4;
        const crossedY =
          ownR.top < r.top ? e.clientY > r.top + r.height / 2 : e.clientY < r.top + r.height / 2;
        if ((sameRow && crossed) || (!sameRow && crossedY)) {
          swapWith = o.dataset.vxCta!;
          line = sameRow
            ? {
                x: (ownR.left < r.left ? r.right : r.left) - scaler.left - 2,
                y: r.top - scaler.top,
                w: 4,
                h: r.height,
              }
            : {
                x: r.left - scaler.left,
                y: (ownR.top < r.top ? r.bottom : r.top) - scaler.top - 2,
                w: r.width,
                h: 4,
              };
        }
      }
      setDrag({ ...drag, active: true, swapWith, line });
    }
  };

  const endDrag = async (e: ReactPointerEvent, cancel = false) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    setDrag(null);
    if (d.kind === 'overlay') {
      const el = overlayEl(d.sectionId, d.overlayId);
      if (cancel || !d.active) {
        if (el) paintOverlay(el, d.start);
        return;
      }
      await commitOverlay(d.sectionId, d.overlayId, d.start, d.box);
      return;
    }
    if (cancel || !d.active) return;
    if (d.kind === 'section' && d.gap !== null) {
      const ops = sectionMoveOps(d.sectionId, d.gap);
      if (ops.length)
        await props.commit(
          ops,
          device === 'mobile' ? t('studio.summary.moveMobile') : t('studio.summary.move'),
        );
    }
    if (d.kind === 'cta' && d.swapWith) await swapCtas(d.sectionId, d.path, d.swapWith);
  };

  /** 見た目の並びで gap 番目の前に移す操作（PC：文書の順、スマホ：スマホだけの並び） */
  const sectionMoveOps = (sectionId: string, gap: number): EditOp[] => {
    const sections = props.page.sections;
    if (device === 'desktop') {
      const visible = visualSections()
        .map((el) => el.id)
        .filter((id) => id !== sectionId);
      const anchor = visible[gap];
      const without = sections.filter((s) => s.id !== sectionId);
      const toIndex = anchor ? without.findIndex((s) => s.id === anchor) : without.length;
      const from = sections.findIndex((s) => s.id === sectionId);
      if (toIndex === from) return [];
      return [{ op: 'move_section', pageId: props.page.id, sectionId, toIndex }];
    }
    // スマホ：見えているセクションの新しい並びを mobile.order で表す（PCの並びは変えない）
    const shown = mobileOrder(sections).filter((s) => !s.layout?.mobile?.hidden);
    const without = shown.filter((s) => s.id !== sectionId);
    const moving = sections.find((s) => s.id === sectionId)!;
    const next = [...without.slice(0, gap), moving, ...without.slice(gap)];
    if (next.map((s) => s.id).join() === shown.map((s) => s.id).join()) return [];
    return next.flatMap((s, i): EditOp[] => {
      const order = i - next.length;
      if (s.layout?.mobile?.order === order) return [];
      return [
        {
          op: 'set_section_layout',
          pageId: props.page.id,
          sectionId: s.id,
          device: 'mobile',
          layout: { ...s.layout?.mobile, order },
        },
      ];
    });
  };

  /** 同じボタンの並びにある、もう1つのボタン */
  const otherCta = (sectionId: string, path: string): string | null => {
    const sec = pageRef.current?.querySelector(`section[id="${sectionId}"]`);
    const own = sec?.querySelector<HTMLElement>(`[data-vx-cta="${path}"]`);
    const group = own?.closest('[data-vx-actions]');
    const other = [...(group?.querySelectorAll<HTMLElement>('[data-vx-cta]') ?? [])].find(
      (x) => x !== own,
    );
    return other?.dataset.vxCta ?? null;
  };

  /** ボタンを入れ替える（主・副のボタンの中身を入れ替え、1つの版にする） */
  const swapCtas = async (sectionId: string, a: string, b: string) => {
    const section = props.page.sections.find((s) => s.id === sectionId);
    if (!section) return;
    const ka = a.replace('props.', '');
    const kb = b.replace('props.', '');
    const p = section.props as Record<string, unknown>;
    if (!p[ka] || !p[kb]) return;
    await props.commit(
      [
        {
          op: 'update_section',
          pageId: props.page.id,
          sectionId,
          changes: { props: { [ka]: p[kb], [kb]: p[ka] } },
        },
      ],
      t('studio.summary.swapCta'),
    );
    props.onSelect({ kind: 'element', sectionId, path: b });
  };

  // ------------------------------------------------------------------
  // ポインター：クリックで選択、ダブルクリックで文字を書き換える。3Dの上のドラッグは視点の回転だけ
  // ------------------------------------------------------------------
  const onPointerDownCapture = (e: ReactPointerEvent) => {
    downAt.current = { x: e.clientX, y: e.clientY };
  };
  const moved = (e: { clientX: number; clientY: number }) =>
    !!downAt.current && Math.hypot(e.clientX - downAt.current.x, e.clientY - downAt.current.y) > 4;

  const onClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (editorRef.current?.contains(target)) return;
    const link = target.closest('a');
    if (link) {
      e.preventDefault();
      const href = link.getAttribute('href') ?? '';
      if ((e.metaKey || e.ctrlKey) && href.startsWith('#page:')) {
        props.onNavigatePage(href.slice(6));
        return;
      }
    }
    if (target.closest('form')) e.preventDefault();
    // 3Dを回したドラッグは選択にしない
    if (moved(e)) return;
    if (edit) finishEdit(true);
    props.onSelect(selectionAt(target));
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const sel = selectionAt(target);
    if (sel?.kind === 'element') startEdit(sel.sectionId, sel.path, { x: e.clientX, y: e.clientY });
  };

  const lastHover = useRef<Element | null>(null);
  const onPointerMove = (e: ReactPointerEvent) => {
    if (drag) return onDragMove(e);
    const target = e.target as HTMLElement;
    const el =
      target.closest('[data-vx-cta]') ??
      target.closest('[data-vx-path]') ??
      (target.closest('.site-scene') && !target.closest('section')
        ? target.closest('.site-scene')
        : null) ??
      target.closest('section[data-vx-section]');
    if (el === lastHover.current) return;
    lastHover.current = el;
    setHoverBox(el && el !== elementOf(selection) ? boxOf(el) : null);
  };

  // ------------------------------------------------------------------
  // 描画
  // ------------------------------------------------------------------
  const ctx: RenderContext = { ...props.renderCtx, editing: true };
  const selectedSection =
    selection && (selection.kind === 'section' || selection.kind === 'element')
      ? props.page.sections.find((s) => s.id === selection.sectionId)
      : undefined;
  const selectedField =
    selection?.kind === 'element' && selectedSection
      ? textFieldsOf(selectedSection).find(
          (f) => f.path === selection.path || f.path === `${selection.path}.label`,
        )
      : undefined;
  const isCta = selection?.kind === 'element' && ACTIVE_CTA.test(selection.path);
  const overlayMatch = selection?.kind === 'element' ? OVERLAY_PATH.exec(selection.path) : null;
  const overlaySel =
    selection?.kind === 'element' && overlayMatch
      ? { sectionId: selection.sectionId, id: overlayMatch[1]!, path: selection.path }
      : null;
  const overlayDragging = drag?.kind === 'overlay' && drag.active;
  const tag =
    selection?.kind === 'scene'
      ? t('studio.scene.label')
      : selection?.kind === 'page'
        ? t('studio.layers.page')
        : selectedField
          ? t(selectedField.label)
          : selectedSection
            ? t(sectionLabelKey(selectedSection.type))
            : '';

  return (
    <div className="vx-canvas" ref={frameRef} data-device={device}>
      <div
        className="vx-canvas__scaler"
        ref={scalerRef}
        style={{ width: designWidth * scale, height: pageH * scale || undefined }}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => void endDrag(e)}
        onPointerCancel={(e) => void endDrag(e, true)}
        onPointerLeave={() => {
          lastHover.current = null;
          setHoverBox(null);
        }}
      >
        <div
          ref={pageRef}
          className="vx-canvas__page studio__preview-canvas"
          style={{ width: designWidth, transform: `scale(${scale})` }}
          onPointerDownCapture={onPointerDownCapture}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
          data-testid="preview"
          data-device={device}
          data-scale={scale.toFixed(3)}
          data-editing={edit ? 'true' : 'false'}
        >
          <SitePage ctx={ctx} />
          {edit && (
            <div
              ref={editorRef}
              className="vx-inline-editor"
              data-testid="inline-editor"
              contentEditable="plaintext-only"
              suppressContentEditableWarning
              role="textbox"
              aria-multiline={edit.multiline}
              aria-label={
                edit.multiline ? t('studio.inline.labelMultiline') : t('studio.inline.label')
              }
              spellCheck={false}
              lang={props.renderCtx.lang ?? props.doc.meta.locale.slice(0, 2)}
              style={{
                left: edit.box.x,
                top: edit.box.y,
                width: edit.box.w,
                minHeight: edit.box.h,
                ...Object.fromEntries(
                  Object.entries(edit.style).map(([k, v]) => [
                    k.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase()),
                    v,
                  ]),
                ),
                display: edit.style.display === 'inline' ? 'block' : edit.style.display,
              }}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
                onEditorInput();
              }}
              onInput={onEditorInput}
              onKeyDown={(e) => {
                // 変換中（日本語・韓国語の入力）の Enter・Esc は確定・終了に使わない
                if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return;
                e.stopPropagation();
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelled.current = true;
                  finishEdit(false);
                } else if (e.key === 'Enter' && (!edit.multiline || e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  finishEdit(true);
                }
              }}
              onBlur={() => {
                if (!cancelled.current) finishEdit(true);
              }}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
            />
          )}
        </div>

        {/* 枠・ツールバー・挿入位置（縮小しない座標で描く） */}
        <div className="vx-overlay" aria-hidden={false}>
          {hoverBox && !drag && <div className="vx-hover" style={boxStyle(hoverBox)} />}
          {selBox && !edit && (
            <div
              className="vx-sel"
              style={boxStyle(overlayDragging && drag.rect ? drag.rect : selBox)}
              data-testid="selection-box"
            >
              <span className="vx-sel__tag">{tag}</span>
            </div>
          )}
          {/* 重ね要素：枠の中をドラッグで移動、右端のつまみで幅、矢印キーでも動かせる */}
          {overlaySel && selBox && !edit && !locked && (
            <div
              className="vx-ovmove"
              style={boxStyle(overlayDragging && drag.rect ? drag.rect : selBox)}
              role="button"
              tabIndex={0}
              aria-label={t('studio.toolbar.overlayMove')}
              title={t('studio.toolbar.overlayMove')}
              data-testid="overlay-move"
              onPointerDown={(e) =>
                startOverlayDrag(e, overlaySel.sectionId, overlaySel.id, 'move')
              }
              onDoubleClick={() => startEdit(overlaySel.sectionId, overlaySel.path)}
              onKeyDown={(e) => nudgeOverlay(e, overlaySel.sectionId, overlaySel.id)}
            >
              <span
                className="vx-ovresize"
                role="button"
                aria-label={t('studio.toolbar.overlayResize')}
                title={t('studio.toolbar.overlayResize')}
                data-testid="overlay-resize"
                onPointerDown={(e) =>
                  startOverlayDrag(e, overlaySel.sectionId, overlaySel.id, 'resize')
                }
              />
            </div>
          )}
          {overlayDragging &&
            drag.guides.map((g, i) => (
              <div key={i} className="vx-guide" style={boxStyle(g)} data-testid="align-guide" />
            ))}
          {selBox && !edit && !drag && selection && selection.kind !== 'page' && (
            <div
              className="vx-toolbar"
              role="toolbar"
              aria-label={t('studio.toolbar.label', { name: tag })}
              style={{
                left: Math.max(0, selBox.x + selBox.w - 8),
                top: Math.max(4, selBox.y - 40),
              }}
            >
              {selection.kind === 'element' && !locked && (
                <button
                  type="button"
                  className="vx-tool"
                  onClick={() => startEdit(selection.sectionId, selection.path)}
                  title={t('studio.toolbar.editText')}
                >
                  <Icon name="text" size={15} />
                  <span>{t('studio.toolbar.editText')}</span>
                </button>
              )}
              {!locked && (
                <button
                  type="button"
                  className="vx-tool vx-tool--ai"
                  onClick={props.onAskAi}
                  data-testid="toolbar-ai"
                >
                  <Icon name="spark" size={15} />
                  <span>{t('studio.toolbar.ai')}</span>
                </button>
              )}
              {isCta && !locked && selection.kind === 'element' && (
                <span
                  className="vx-tool vx-tool--drag"
                  role="button"
                  tabIndex={0}
                  aria-label={t('studio.toolbar.dragCta')}
                  title={t('studio.toolbar.dragCtaHint')}
                  data-testid="cta-drag"
                  onPointerDown={(e) => startCtaDrag(e, selection.sectionId, selection.path)}
                  onKeyDown={(e) => {
                    // キーボードの代替：左右の矢印で隣のボタンと入れ替える
                    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                    e.preventDefault();
                    const other = otherCta(selection.sectionId, selection.path);
                    if (other) void swapCtas(selection.sectionId, selection.path, other);
                  }}
                >
                  <Icon name="drag" size={15} />
                </span>
              )}
              {selectedSection && selection.kind === 'section' && !locked && (
                <>
                  <span
                    className="vx-tool vx-tool--drag"
                    role="button"
                    tabIndex={0}
                    aria-label={t('studio.toolbar.drag')}
                    title={t('studio.toolbar.dragHint')}
                    data-testid="section-drag"
                    onPointerDown={(e) => startSectionDrag(e, selectedSection.id)}
                    onKeyDown={(e) => {
                      // キーボードの代替：上下の矢印で1つずつ動かす
                      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                        e.preventDefault();
                        props.onMoveSection(selectedSection.id, e.key === 'ArrowUp' ? -1 : 1);
                      }
                    }}
                  >
                    <Icon name="drag" size={15} />
                  </span>
                  <button
                    type="button"
                    className="vx-tool"
                    aria-label={t('studio.toolbar.up')}
                    title={t('studio.toolbar.up')}
                    onClick={() => props.onMoveSection(selectedSection.id, -1)}
                  >
                    <Icon name="chevronDown" size={15} style={{ transform: 'rotate(180deg)' }} />
                  </button>
                  <button
                    type="button"
                    className="vx-tool"
                    aria-label={t('studio.toolbar.down')}
                    title={t('studio.toolbar.down')}
                    onClick={() => props.onMoveSection(selectedSection.id, 1)}
                  >
                    <Icon name="chevronDown" size={15} />
                  </button>
                  <button
                    type="button"
                    className="vx-tool vx-tool--danger"
                    aria-label={t('studio.toolbar.remove')}
                    title={t('studio.toolbar.remove')}
                    onClick={() => props.onRemoveSection(selectedSection.id)}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </>
              )}
            </div>
          )}
          {drag?.active && drag.line && (
            <div className="vx-insert" style={boxStyle(drag.line)} data-testid="drop-indicator">
              {drag.kind === 'section' && (
                <span>
                  {device === 'mobile' ? t('studio.drag.mobileOnly') : t('studio.drag.here')}
                </span>
              )}
            </div>
          )}
          {drag?.kind === 'section' && drag.active && drag.ghost && (
            <div className="vx-ghost" style={boxStyle(drag.ghost)}>
              {selectedSection ? t(sectionLabelKey(selectedSection.type)) : ''}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

function boxStyle(b: Box) {
  return { left: b.x, top: b.y, width: b.w, height: b.h };
}
