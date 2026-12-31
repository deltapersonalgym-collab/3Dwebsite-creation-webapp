'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { fixedArea } from './fixed';
import { Icon, type IconName } from './Icon';
import './iconbtn.css';
import './popover.css';

export type Side = 'below' | 'left' | 'right' | 'above';

const GAP = 6;
const EDGE = 8;

/** What takes the focus first. A disabled entry refuses it, and the keyboard would stay outside. */
const FIRST = ':is([role^="menuitem"], input, textarea, select, button):not(:disabled)';

/** Keeps a box next to its anchor and inside the area it may cover. */
function place(
  anchor: DOMRect,
  box: { w: number; h: number },
  side: Side,
  area: ReturnType<typeof fixedArea>,
) {
  let x: number;
  let y: number;
  if (side === 'below' || side === 'above') {
    x = anchor.left;
    y = side === 'below' ? anchor.bottom + GAP : anchor.top - GAP - box.h;
    if (
      side === 'below' &&
      y + box.h > area.bottom - EDGE &&
      anchor.top - GAP - box.h > area.top + EDGE
    )
      y = anchor.top - GAP - box.h;
    // Aligned with the far edge where the near one has no room
    if (x + box.w > area.right - EDGE) x = anchor.right - box.w;
  } else {
    y = anchor.top;
    x = side === 'right' ? anchor.right + GAP : anchor.left - GAP - box.w;
    if (side === 'left' && x < area.left + EDGE) x = anchor.right + GAP;
    if (side === 'right' && x + box.w > area.right - EDGE) x = anchor.left - GAP - box.w;
  }
  const within = (at: number, size: number, from: number, to: number) =>
    Math.max(from + EDGE, Math.min(at, to - size - EDGE));
  return {
    x: Math.round(within(x, box.w, area.left, area.right) - area.x),
    y: Math.round(within(y, box.h, area.top, area.bottom) - area.y),
  };
}

/** The studio around a control, so that a popover keeps its look and stays inside its landmarks. */
const rootOf = (el: Element | null) => el?.closest('.vx-studio') ?? document.body;

/**
 * A small window beside the control that opened it. Closes on Escape and on a press outside, and
 * gives the focus back.
 */
export function Popover({
  anchor,
  onClose,
  side = 'below',
  label,
  role = 'dialog',
  className = '',
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  side?: Side;
  label: string;
  role?: 'dialog' | 'menu';
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useLayoutEffect(() => {
    const move = () => {
      const a = anchor.current?.getBoundingClientRect();
      const b = box.current;
      if (a && b)
        setAt(place(a, { w: b.offsetWidth, h: b.offsetHeight }, side, fixedArea(anchor.current)));
    };
    move();
    const grown = new ResizeObserver(move);
    grown.observe(box.current!);
    window.addEventListener('resize', move);
    return () => {
      grown.disconnect();
      window.removeEventListener('resize', move);
    };
  }, [anchor, side]);

  // Browsers refuse the focus to what cannot be seen, and the box is hidden until it has its place
  const placed = at !== null;
  useEffect(() => {
    if (!placed) return;
    const find = (what: string) => box.current?.querySelector<HTMLElement>(what);
    const first = find('[data-autofocus]') ?? find(FIRST) ?? box.current;
    first?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const opener = anchor.current;
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (box.current?.contains(target) || opener?.contains(target)) return;
      // A popover opened from inside this one is not outside
      if ((target as Element).closest?.('.vx-pop')?.getAttribute('data-from') === 'pop') return;
      close.current();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      // Only when the focus would otherwise be lost
      if (!document.activeElement || document.activeElement === document.body)
        opener?.focus({ preventScroll: true });
    };
  }, [anchor]);

  const keys = (e: KeyboardEvent) => {
    // Escape takes back what is being composed in a field in here, and nothing more
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      anchor.current?.focus({ preventScroll: true });
    }
    if (role !== 'menu' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const items = [
      ...box.current!.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)'),
    ];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? items.length - 1
          : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[to]?.focus();
  };

  return createPortal(
    <div
      ref={box}
      className={`vx-pop ${className}`}
      role={role}
      tabIndex={-1}
      aria-label={label}
      data-from={anchor.current?.closest('.vx-pop') ? 'pop' : undefined}
      style={at ? { left: at.x, top: at.y } : { left: 0, top: 0, visibility: 'hidden' }}
      onKeyDown={keys}
    >
      {children}
    </div>,
    rootOf(anchor.current),
  );
}

export type MenuItem =
  | {
      label: string;
      icon?: IconName;
      /** Shown at the end of the row. */
      hint?: string;
      disabled?: boolean;
      danger?: boolean;
      /** Shows a check mark. */
      checked?: boolean;
      href?: string;
      /** Opens the link in a new tab. */
      blank?: boolean;
      run?: () => void;
    }
  /** Opens another list in the place of this one. */
  | { label: string; items: MenuItem[] }
  | 'line';

/** A button that opens a list of actions. */
export function MenuButton({
  label,
  value,
  items,
  children,
  className = 'vx-iconbtn',
  side = 'below',
  title,
}: {
  label: string;
  /** What the button shows, if that is not its label. Whoever says it aloud reaches the button too. */
  value?: string;
  items: MenuItem[];
  children: ReactNode;
  className?: string;
  side?: Side;
  title?: string;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label={value ? `${label}: ${value}` : label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title ?? label}
        onClick={() => setOpen((v) => !v)}
      >
        {children}
      </button>
      {open && (
        <Popover anchor={button} onClose={close} label={label} role="menu" side={side}>
          <MenuList items={items} onDone={close} />
        </Popover>
      )}
    </>
  );
}

export function MenuList({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const inner = open === null ? null : items[open];
  const inside = inner && inner !== 'line' && 'items' in inner ? inner : null;
  const swap = (to: number | null) => {
    flushSync(() => setOpen(to));
    list.current?.querySelector<HTMLElement>(FIRST)?.focus();
  };
  const shown = inside?.items ?? items;
  const marks = shown.some((i) => i !== 'line' && 'checked' in i && i.checked !== undefined);
  return (
    <div ref={list} className="vx-menulist">
      {inside && (
        <>
          <button type="button" role="menuitem" onClick={() => swap(null)}>
            <Icon name="chevronLeft" size={14} />
            <span className="vx-menulist__label">{inside.label}</span>
          </button>
          <hr />
        </>
      )}
      {shown.map((it, i) => {
        if (it === 'line') return <hr key={i} />;
        if ('items' in it)
          return (
            <button
              key={i}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              onClick={() => swap(i)}
            >
              {marks && <span className="vx-menulist__mark" />}
              <span className="vx-menulist__label">{it.label}</span>
              <Icon name="chevronRight" size={14} />
            </button>
          );
        const body = (
          <>
            {marks && (
              <span className="vx-menulist__mark">
                {it.checked && <Icon name="check" size={14} />}
              </span>
            )}
            {it.icon && <Icon name={it.icon} size={16} />}
            <span className="vx-menulist__label">{it.label}</span>
            {it.hint && <kbd>{it.hint}</kbd>}
          </>
        );
        return it.href ? (
          <a
            key={i}
            role="menuitem"
            href={it.href}
            onClick={onDone}
            {...(it.blank ? { target: '_blank', rel: 'noopener' } : {})}
          >
            {body}
          </a>
        ) : (
          <button
            key={i}
            type="button"
            role={it.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={it.checked}
            disabled={it.disabled}
            data-danger={it.danger || undefined}
            onClick={() => {
              onDone();
              it.run?.();
            }}
          >
            {body}
          </button>
        );
      })}
    </div>
  );
}
