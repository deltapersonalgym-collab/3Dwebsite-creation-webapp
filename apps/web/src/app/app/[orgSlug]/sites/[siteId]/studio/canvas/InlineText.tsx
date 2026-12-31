'use client';

import type { EditOp, Section } from '@mirai/site-schema';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react';
import { useT } from '@/i18n/client';
import { useStudio } from '../context';
import { fieldChanges, readPath, textFieldsOf, tidyBreaks, type TextField } from '../model';
import { boxOf, sectionEl } from './dom';
import type { Box } from './geometry';

/** A text that is being edited where it stands. */
export interface Editing {
  sectionId: string;
  path: string;
  /** Where the caret goes. Without it everything is selected. */
  point?: { x: number; y: number };
}

export interface InlineTextApi {
  /** Saves what is written so far. The field stays open. */
  save(): void;
}

/** What makes the field look like the text it covers. */
const LOOK = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-stretch',
  'font-feature-settings',
  'font-variation-settings',
  'line-height',
  'letter-spacing',
  'color',
  'text-align',
  'text-transform',
  'text-shadow',
  'text-wrap-style',
  'word-break',
  'line-break',
  'overflow-wrap',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'background-color',
  'border-radius',
  'align-items',
  'justify-content',
] as const;

function look(el: HTMLElement, multiline: boolean): CSSProperties {
  const own = getComputedStyle(el);
  // Several paragraphs: the box is the container, the letters are those of the first paragraph
  const letters = multiline ? getComputedStyle(el.querySelector('p') ?? el) : own;
  const style: Record<string, string> = {};
  for (const k of LOOK) {
    const from = /^(font|line-height|letter|color|text)/.test(k) ? letters : own;
    style[k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = from.getPropertyValue(k);
  }
  style.display = /flex/.test(own.display) ? 'flex' : 'block';
  return style as CSSProperties;
}

/** The place in the text under the pointer. Firefox knows only the newer of the two names. */
function caretAt({ x, y }: { x: number; y: number }): Range | null {
  if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
  const at = document.caretPositionFromPoint?.(x, y);
  if (!at) return null;
  const range = document.createRange();
  range.setStart(at.offsetNode, at.offset);
  return range;
}

const textOf = (el: HTMLElement, field: TextField) => {
  const v = el.innerText.replace(/\r/g, '');
  if (field.multiline) return v.replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
  return field.breaks ? tidyBreaks(v) : v.replace(/\s*\n+\s*/g, ' ').trim();
};

/**
 * A text field laid over the text on the page. The page is drawn with every letter, so that what
 * comes below moves as it will when the text is saved.
 */
export function InlineText({
  editing,
  section,
  root,
  scale,
  onClose,
  ref,
}: {
  editing: Editing;
  /** The section as it is on the canvas. */
  section: Section;
  root: HTMLElement;
  scale: number;
  onClose: () => void;
  ref?: Ref<InlineTextApi>;
}) {
  const t = useT();
  const { preview, commit, say, pageId, lang } = useStudio();
  const { sectionId, path } = editing;
  const field = textFieldsOf(section).find((f) => f.path === path) as TextField;
  const box = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const done = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [first] = useState(() => (readPath(section, path) as string | undefined) ?? '');
  const saved = useRef(first);
  const [frame, setFrame] = useState<{ at: Box; style: CSSProperties } | null>(null);
  const covered = useRef<HTMLElement | null>(null);

  const target = useCallback(
    () =>
      sectionEl(root, sectionId)?.querySelector<HTMLElement>(
        `[data-vx-path="${CSS.escape(path)}"]`,
      ) ?? null,
    [root, sectionId, path],
  );

  // The text below stays in the layout and only becomes invisible, so its box is always the true one
  useLayoutEffect(() => {
    const el = target();
    if (!el) return;
    const measure = () => {
      if (!el.isConnected) return;
      const at = boxOf(el, root, scale);
      setFrame((f) =>
        f && (Object.keys(at) as (keyof Box)[]).every((k) => Math.abs(f.at[k] - at[k]) < 0.1)
          ? f
          : // The size of a large heading and its line breaks depend on the text
            { at, style: look(el, field.multiline) },
      );
    };
    measure();
    covered.current = el;
    el.style.visibility = 'hidden';
    const grown = new ResizeObserver(measure);
    grown.observe(el);
    grown.observe(root);
    return () => {
      grown.disconnect();
      covered.current = null;
      // The new text is drawn first, so that the old one does not flash up
      requestAnimationFrame(() => {
        if (covered.current !== el) el.style.visibility = '';
      });
    };
  }, [target, root, scale, field.multiline]);

  const ready = !!frame;
  const { point } = editing;
  useLayoutEffect(() => {
    const el = box.current;
    if (!ready || !el || el.dataset.filled) return;
    el.dataset.filled = '';
    el.textContent = first;
    el.focus({ preventScroll: true });
    const range = (point && caretAt(point)) || document.createRange();
    if (!el.contains(range.startContainer)) range.selectNodeContents(el);
    const picked = window.getSelection();
    picked?.removeAllRanges();
    picked?.addRange(range);
  }, [ready, first, point]);

  /** The whole text goes in at once. An empty one is refused where the page cannot do without it. */
  const opsFor = (text: string): EditOp[] | null => {
    if (!text && field.required) return null;
    const { changes, unset } = fieldChanges(section, path, text || undefined);
    if (!Object.keys(changes).length && !unset?.length) return null;
    return [
      { op: 'update_section', pageId, sectionId, changes, ...(unset?.length ? { unset } : {}) },
    ];
  };
  const read = () => textOf(box.current!, field).slice(0, field.max);
  const save = () => {
    clearTimeout(timer.current);
    const text = read();
    const ops = text === saved.current ? null : opsFor(text);
    if (!ops) return void preview(null);
    saved.current = text;
    commit(
      ops,
      t('studio.summary.text', {
        field: t(field.label),
        section: t(`studio.section.${section.type}`),
      }),
    );
  };
  const close = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    clearTimeout(timer.current);
    if (keep) save();
    else preview(null);
    onClose();
  };
  const input = () => {
    const el = box.current!;
    // Letters beyond the limit are not taken, the caret stays where it is
    const { length } = textOf(el, field);
    if (length > field.max) {
      if (composing.current) return;
      const reason = t('canvas.fault.tooLong', { max: field.max, length });
      say({ tone: 'error', text: t('canvas.save.invalidBecause', { reason }) });
      document.execCommand('undo');
      return;
    }
    clearTimeout(timer.current);
    if (composing.current) return;
    // Without a letter the page would drop the element, and the field would have nothing to cover
    const text = read();
    const ops = text ? opsFor(text) : null;
    if (ops) preview(ops);
    timer.current = setTimeout(save, 3000);
  };
  useImperativeHandle(ref, () => ({
    save: () => {
      if (box.current && !done.current) save();
    },
  }));
  useEffect(() => () => clearTimeout(timer.current), []);

  if (!frame) return null;
  const { at, style } = frame;
  return (
    <div
      ref={box}
      className="vx-inline"
      data-testid="inline-editor"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      role="textbox"
      aria-multiline={field.multiline || field.breaks || false}
      aria-label={t(
        field.multiline
          ? 'studio.inline.labelMultiline'
          : field.breaks
            ? 'studio.inline.labelHeading'
            : 'studio.inline.label',
      )}
      spellCheck={false}
      lang={lang}
      style={{ ...style, left: at.x, top: at.y, width: at.w, minHeight: at.h }}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
        input();
      }}
      onInput={input}
      onKeyDown={(e) => {
        // While Japanese or Korean is being composed, Enter and Escape belong to the input method
        if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return;
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          close(false);
        } else if (e.key === 'Enter') {
          const newLine = field.multiline || (field.breaks && e.shiftKey);
          if (newLine && !e.metaKey && !e.ctrlKey) return;
          e.preventDefault();
          close(true);
        }
      }}
      onBlur={() => close(true)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}
