'use client';

import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { useStudio, type PanelKey } from './context';
import { AddPanel } from './panels/AddPanel';
import { AiPanel } from './panels/AiPanel';
import { AssetsPanel } from './panels/AssetsPanel';
import { HistoryPanel } from './panels/HistoryPanel';
import { KeysPanel } from './panels/KeysPanel';
import { LanguagesPanel } from './panels/LanguagesPanel';
import { LayersPanel } from './panels/LayersPanel';
import { ThemePanel } from './panels/ThemePanel';

const ITEMS: { key: PanelKey; icon: IconName; edit?: boolean }[] = [
  { key: 'add', icon: 'plus', edit: true },
  { key: 'layers', icon: 'layers' },
  { key: 'assets', icon: 'image' },
  { key: 'ai', icon: 'spark', edit: true },
  { key: 'design', icon: 'palette', edit: true },
  { key: 'languages', icon: 'globe' },
  { key: 'history', icon: 'history' },
];

/** The tools on the left edge. Each opens its panel next to it; a second click closes it. */
export function Rail() {
  const t = useT();
  const { panel, openPanel, inspector, setInspector, canEdit, ai, narrow, suggestion } =
    useStudio();
  return (
    <nav className="vx-rail" aria-label={t('panels.rail')}>
      {ITEMS.filter((i) => (canEdit || !i.edit) && (ai || i.key !== 'ai')).map((i) => (
        <button
          key={i.key}
          type="button"
          className="vx-rail__item"
          aria-pressed={panel === i.key}
          aria-label={t(`panels.title.${i.key}`)}
          data-tip={t(`panels.title.${i.key}`)}
          onClick={() => openPanel(panel === i.key ? null : i.key)}
        >
          <Icon name={i.icon} size={20} />
        </button>
      ))}
      {narrow && (
        <button
          type="button"
          className="vx-rail__item"
          aria-pressed={inspector}
          aria-label={t('panels.title.inspector')}
          data-tip={t('panels.title.inspector')}
          data-dot={!!suggestion || undefined}
          onClick={() => setInspector(!inspector)}
        >
          <Icon name="settings" size={20} />
        </button>
      )}
    </nav>
  );
}

const PANELS: Record<PanelKey, () => ReactNode> = {
  add: AddPanel,
  layers: LayersPanel,
  assets: AssetsPanel,
  ai: AiPanel,
  design: ThemePanel,
  languages: LanguagesPanel,
  history: HistoryPanel,
  keys: KeysPanel,
};

export function LeftPanel() {
  const t = useT();
  const { panel, openPanel } = useStudio();
  if (!panel) return null;
  const Body = PANELS[panel];
  const title = t(`panels.title.${panel}`);
  return (
    <aside className="vx-panel vx-panel--left" aria-label={title} data-panel={panel}>
      <PanelHead title={title} onClose={() => openPanel(null)} />
      <div className="vx-panel__body">
        <Body />
      </div>
    </aside>
  );
}

export function PanelHead({
  title,
  onClose,
  children,
}: {
  title: ReactNode;
  onClose: () => void;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <header className="vx-panel__head">
      <h2>{title}</h2>
      {children}
      <button
        type="button"
        className="vx-iconbtn vx-iconbtn--s"
        aria-label={t('common.close')}
        title={t('common.close')}
        onClick={onClose}
      >
        <Icon name="close" size={14} />
      </button>
    </header>
  );
}
