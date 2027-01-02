'use client';

import { useSyncExternalStore } from 'react';
import { useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';

const never = () => () => {};
/** ⌘ on a Mac, Ctrl elsewhere. The server does not know, so it starts with Ctrl. */
export function useMod(): string {
  return useSyncExternalStore(
    never,
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'),
    () => 'Ctrl',
  );
}

/** Writes a shortcut the way the computer does: ⌘⇧Z on a Mac, Ctrl+Shift+Z elsewhere. */
export function useShortcutText(): (keys: string) => string {
  const mod = useMod();
  return (keys) => {
    const parts = keys.split(' ').map((k) => (k === 'mod' ? mod : k));
    return mod === '⌘' ? parts.map((k) => (k === 'Shift' ? '⇧' : k)).join('') : parts.join('+');
  };
}

type Row = [keys: string, what: MessageKey];
const GROUPS: { title: MessageKey; rows: Row[] }[] = [
  {
    title: 'panels.keys.general',
    rows: [
      ['mod Z', 'panels.keys.undo'],
      ['mod Shift Z', 'panels.keys.redo'],
      ['mod D', 'panels.keys.duplicate'],
      ['Delete', 'panels.keys.remove'],
      ['Esc', 'panels.keys.up'],
      ['A', 'panels.keys.add'],
      ['P', 'panels.keys.play'],
      ['\\', 'panels.keys.panels'],
      ['?', 'panels.keys.list'],
    ],
  },
  {
    title: 'panels.keys.page',
    rows: [
      ['Enter', 'panels.keys.text'],
      ['Shift Enter', 'panels.keys.break'],
      ['↑ ↓', 'panels.keys.next'],
      ['Alt ↑ ↓', 'panels.keys.move'],
      ['Alt ← →', 'panels.keys.swap'],
      ['← →', 'panels.keys.unfold'],
      ['mod 0', 'panels.keys.fit'],
      ['mod 1', 'panels.keys.full'],
      ['mod wheel', 'panels.keys.zoom'],
      ['Space drag', 'panels.keys.pan'],
    ],
  },
  {
    title: 'panels.keys.scene',
    rows: [
      ['W', 'panels.keys.translate'],
      ['E', 'panels.keys.rotate'],
      ['R', 'panels.keys.scale'],
      ['↑ ↓ ← →', 'panels.keys.nudge'],
      ['Shift', 'panels.keys.snap'],
    ],
  },
];

export function KeysPanel() {
  const t = useT();
  const mod = useMod();
  const word: Record<string, string> = {
    mod,
    wheel: t('panels.keys.wheel'),
    drag: t('panels.keys.drag'),
  };
  return (
    <div className="vx-keys">
      {GROUPS.map((g) => (
        <section key={g.title} aria-label={t(g.title)}>
          <h3>{t(g.title)}</h3>
          <dl>
            {g.rows.map(([keys, what]) => (
              <div key={what}>
                <dt>{t(what)}</dt>
                <dd>
                  {keys.split(' ').map((k) => (
                    <kbd key={k}>{word[k] ?? k}</kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
