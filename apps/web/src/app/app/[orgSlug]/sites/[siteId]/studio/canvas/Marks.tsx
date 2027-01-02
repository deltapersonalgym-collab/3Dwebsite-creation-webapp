'use client';

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Mark } from './dom';
import type { Box } from './geometry';

/**
 * Everything the studio draws over the page. The marks use the coordinates of the page itself, so
 * they scroll with it, and `--s`, the scale of the canvas, to keep their weight on screen.
 */

const at = (b: Box): CSSProperties => ({ left: b.x, top: b.y, width: b.w, height: b.h });

/** A frame around something. What stays in place while the page scrolls has a frame that does too. */
export function Frame({
  mark,
  kind,
  inset,
  testId,
  children,
}: {
  mark: Mark;
  kind: 'hover' | 'selected';
  /** Drawn inside the edges, for things that fill the width. */
  inset?: boolean;
  testId?: string;
  children?: ReactNode;
}) {
  const { box, pinned } = mark;
  const frame = (
    <div
      className="vx-mark"
      data-kind={kind}
      data-inset={inset || undefined}
      data-testid={pinned ? undefined : testId}
      style={pinned ? { position: 'sticky', top: pinned.top, height: pinned.h } : at(box)}
    >
      {children}
    </div>
  );
  return pinned ? (
    <div className="vx-mark__area" style={at(box)} data-testid={testId}>
      {frame}
    </div>
  ) : (
    frame
  );
}

/** The height of the bar, larger for fingers (studio.css). */
const barHeight = (): number => (window.matchMedia('(pointer: coarse)').matches ? 46 : 34);
const GAP = 8;
/** What stays free between the bar and the edge of the page where there is no room for the gap. */
const EDGE = 2;

/**
 * Holds the actions of a section or an element: above it where there is room, and at the top of the
 * view once that has scrolled away.
 */
export function Holder({
  box,
  scale,
  inside,
  children,
}: {
  box: Box;
  scale: number;
  /** For a section at the top of the page: over its upper edge instead of below it. */
  inside: boolean;
  children: ReactNode;
}) {
  const [height] = useState(barHeight);
  const [bar, gap] = [height / scale, GAP / scale];
  const edge = EDGE / scale;
  const hold = useRef<HTMLDivElement>(null);
  // With its upper edge scrolled away, the bar would lie on the very thing it belongs to
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = hold.current!;
    const view = el.closest('.vx-scroll');
    if (inside || !view) return setCut(false);
    const top = el.offsetParent!.getBoundingClientRect().top + box.y * scale;
    setCut(top - height - EDGE < view.getBoundingClientRect().top);
  }, [box.y, scale, inside, height]);
  const above = box.y >= bar + edge && !cut;
  const top = above
    ? Math.max(edge, box.y - bar - gap)
    : inside
      ? box.y + gap
      : box.y + box.h + gap;
  const reach = above || inside ? box.y + box.h - top : bar;
  return (
    <div ref={hold} className="vx-hold" style={{ top, height: Math.max(bar, reach) }}>
      <div className="vx-hold__row">
        <span style={{ flexBasis: box.x + (inside ? gap : 0) }} />
        <div style={{ zoom: 1 / scale }}>{children}</div>
      </div>
    </div>
  );
}

/** A line where something would go. */
export function DropLine({
  y,
  note,
  testId = 'drop-indicator',
}: {
  y: number;
  note?: string;
  testId?: string;
}) {
  return (
    <div className="vx-drop" style={{ top: y }} data-testid={testId}>
      {note && <span>{note}</span>}
    </div>
  );
}
