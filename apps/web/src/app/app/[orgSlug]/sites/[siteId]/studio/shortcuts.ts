'use client';

import { useEffect, useRef } from 'react';
import { useActions } from './actions';
import { dialogOpen } from './canvas/dom';
import { useDoc, useStudio } from './context';
import { entryOf } from './doc-ops';
import { useSelectionName } from './inspector/Inspector';
import { BUTTON_PATH, mobileOrder, objectOf, OVERLAY_PATH, textFieldsOf } from './model';
import { selectablePath } from './panels/LayersPanel';

/** Where keys write text. */
const inField = (el: Element) => !!el.closest('input, textarea, select, [contenteditable]');
const TEXTLESS = 'input[type="range"], input[type="checkbox"], input[type="radio"]';

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** The letter on the key, also while a Japanese or Korean input method is on. */
const letterOf = (e: KeyboardEvent) =>
  /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code.replace(/^Key/, '').toLowerCase();

/** The keyboard for the whole studio. The list for people is in KeysPanel. */
export function useShortcuts() {
  const s = useStudio();
  const { attention } = s;
  const act = useActions();
  const { page } = useDoc();
  const name = useSelectionName();

  /** One level out: from an element to its section, from an object to the 3D, then nothing. */
  const up = () => {
    const sel = s.selection;
    if (s.playing) return s.setPlaying(false);
    if (s.suggestion) return s.setSuggestion(null);
    if (s.insertAt !== null) return s.setInsertAt(null);
    if (sel?.kind === 'element') return s.select({ kind: 'section', sectionId: sel.sectionId });
    if (sel?.kind === 'object') return s.select({ kind: 'scene' });
    s.select(null);
  };
  /** One level in: into the text, or to the first element of a section. */
  const into = () => {
    const sel = s.selection;
    if (sel?.kind === 'element') return s.canvas.current?.editText();
    if (sel?.kind !== 'section') return;
    const section = page.sections.find((x) => x.id === sel.sectionId);
    const first = section && textFieldsOf(section)[0];
    if (first)
      s.select({ kind: 'element', sectionId: section.id, path: selectablePath(first.path) });
  };
  const remove = () => {
    const sel = s.selection;
    if (sel?.kind === 'section') act.removeSection(sel.sectionId);
    else if (sel?.kind === 'element') act.removeElement(sel.sectionId, sel.path, name.label);
    else if (sel?.kind === 'object') act.removeObject(sel.objectId);
    else if (sel?.kind === 'scene') act.removeScene();
  };
  const duplicate = () => {
    const sel = s.selection;
    if (sel?.kind === 'section') act.duplicateSection(sel.sectionId);
    else if (sel?.kind === 'object' && objectOf(page.scene, sel.objectId) !== 'model')
      act.duplicateObject(sel.objectId);
    else if (sel?.kind === 'element') {
      const section = page.sections.find((x) => x.id === sel.sectionId);
      if (section && entryOf(section, sel.path)) act.duplicateEntry(sel.sectionId, sel.path);
      else act.duplicateSection(sel.sectionId);
    }
  };
  const arrow = (e: KeyboardEvent, [dx, dy]: [number, number]): boolean => {
    const sel = s.selection;
    if (!sel) return false;
    if (sel.kind === 'object' || (sel.kind === 'element' && OVERLAY_PATH.test(sel.path)))
      return !!s.canvas.current?.nudge(dx, dy, { far: e.shiftKey, size: e.altKey });
    if (!('sectionId' in sel)) return false;
    if (e.altKey && dy) {
      const section = page.sections.find((x) => x.id === sel.sectionId);
      if (sel.kind === 'element' && section && entryOf(section, sel.path))
        act.moveEntry(sel.sectionId, sel.path, dy as -1 | 1);
      else s.canvas.current?.shift(sel.sectionId, dy as -1 | 1);
      return true;
    }
    if (e.altKey && sel.kind === 'element' && BUTTON_PATH.test(sel.path)) {
      act.swapCta(sel.sectionId, sel.path);
      return true;
    }
    if (e.altKey || e.shiftKey || !dy || sel.kind !== 'section') return false;
    // From section to section, in the order on screen
    const order = s.device === 'mobile' ? mobileOrder(page.sections) : page.sections;
    const next = order[order.findIndex((x) => x.id === sel.sectionId) + dy];
    if (next) {
      s.select({ kind: 'section', sectionId: next.id });
      s.canvas.current?.reveal({ sectionId: next.id });
    }
    return true;
  };

  /** Returns whether the key meant something. */
  const run = (e: KeyboardEvent): boolean => {
    const el = e.target instanceof Element ? e.target : document.body;
    const mod = e.metaKey || e.ctrlKey;
    const letter = letterOf(e);
    if (mod && letter === 's') {
      // Everything is saved already. The browser must not offer to save the page itself
      s.store.finish();
      return true;
    }
    if (inField(el) && !el.matches(TEXTLESS)) return false;
    if (e.key === 'Escape') {
      up();
      return true;
    }
    if (s.playing) {
      if (letter !== 'p' || mod || e.altKey) return false;
      s.setPlaying(false);
      return true;
    }
    if (mod) {
      if (e.code === 'Digit0' || e.code === 'Numpad0') s.canvas.current?.zoomTo('fit');
      else if (e.code === 'Digit1' || e.code === 'Numpad1') s.canvas.current?.zoomTo(1);
      else if (e.key === '+' || e.key === '=' || e.key === ';') s.canvas.current?.zoomBy(1);
      else if (e.key === '-') s.canvas.current?.zoomBy(-1);
      else if (!s.canEdit) return false;
      else if (letter === 'z') void (e.shiftKey ? s.store.redo() : s.store.undo());
      else if (letter === 'y') void s.store.redo();
      else if (letter === 'd') duplicate();
      else return false;
      return true;
    }
    // A menu or a small window has the keyboard to itself
    if (el.closest('.vx-pop')) return false;
    const by = ARROWS[e.key];
    if (by && (e.altKey || !el.closest('.vx-panel, .vx-bar, .vx-rail')))
      return (s.canEdit || !e.altKey) && arrow(e, by);
    if (e.altKey) return false;
    if (e.key === '\\' || e.code === 'IntlYen' || e.code === 'IntlRo') {
      const open = !!s.panel || s.inspector;
      s.openPanel(open ? null : 'layers');
      s.setInspector(!open);
      return true;
    }
    if (e.key === '?') {
      s.openPanel(s.panel === 'keys' ? null : 'keys');
      return true;
    }
    if (letter === 'p') {
      s.setPlaying(true);
      return true;
    }
    if (!s.canEdit) return false;
    if (e.key === 'Enter') {
      // The key belongs to the button or link that has the focus
      if (el.closest('button, a, [role="button"], summary')) return false;
      into();
      return true;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (!s.selection) return false;
      remove();
      return true;
    }
    if (letter === 'a') {
      s.openPanel(s.panel === 'add' ? null : 'add');
      return true;
    }
    const mode = ({ w: 'move', e: 'turn', r: 'size' } as const)[letter as 'w' | 'e' | 'r'];
    if (mode && s.selection?.kind === 'object') {
      s.canvas.current?.setMode(mode);
      return true;
    }
    return false;
  };

  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || dialogOpen()) return;
      if (attention.keys() && latest.current(e)) e.preventDefault();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [attention]);
}
