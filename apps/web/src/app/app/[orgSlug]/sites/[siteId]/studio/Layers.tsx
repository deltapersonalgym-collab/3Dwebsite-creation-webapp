'use client';

import type { Page, SiteDocument } from '@mirai/site-schema';
import { useState, type KeyboardEvent } from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import { textFieldsOf, type Selection } from './model';

/**
 * 左の「構成」：ページの一覧と、選んだページのレイヤー（3D演出・セクション・文字とボタン）。
 * キャンバスの選択と同期する。上下の矢印でレイヤーを移り、Alt＋上下でセクションを並べ替える。
 */
export function Layers(props: {
  doc: SiteDocument;
  page: Page;
  selection: Selection;
  onSelect: (sel: Selection) => void;
  onSelectPage: (pageId: string) => void;
  onMoveSection: (sectionId: string, dir: -1 | 1) => void;
  onToggleMobileTop: (sectionId: string) => void;
  onToggleMobileHidden: (sectionId: string) => void;
  onRemoveSection: (sectionId: string) => void;
  onMovePage: (pageId: string, dir: -1 | 1) => void;
  onRemovePage: (pageId: string) => void;
  readOnly: boolean;
  busy: boolean;
}) {
  const t = useT();
  const labels = useLabels();
  const { doc, page, selection } = props;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const selectedSectionId =
    selection && (selection.kind === 'section' || selection.kind === 'element')
      ? selection.sectionId
      : null;

  const onKeyNav = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const list = (
      e.currentTarget.closest('.vx-layers') as HTMLElement | null
    )?.querySelectorAll<HTMLElement>('[data-layer-row]');
    if (!list) return;
    const rows = [...list];
    const i = rows.indexOf(e.target as HTMLElement);
    if (i < 0) return;
    if (e.altKey) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  return (
    <div className="vx-layers" onKeyDown={onKeyNav}>
      <div className="vx-panel__head">
        <Icon name="pages" size={16} />
        <h2>{t('studio.layers.pages')}</h2>
      </div>
      <ul className="vx-pages adm-list studio__pages" aria-label={t('studio.layers.pageList')}>
        {doc.pages.map((p, i) => (
          <li key={p.id}>
            <button
              type="button"
              className="vx-row"
              data-layer-row=""
              aria-current={p.id === page.id}
              onClick={() => props.onSelectPage(p.id)}
            >
              <span className="vx-row__main">{p.title}</span>
              <span className="adm-muted">/{p.slug}</span>
            </button>
            {p.id === page.id && !props.readOnly && (
              <div className="vx-row__actions">
                <button
                  type="button"
                  className="adm-btn adm-btn--ghost adm-btn--small"
                  disabled={i === 0 || props.busy}
                  onClick={() => props.onMovePage(p.id, -1)}
                  aria-label={t('studio.layers.pageUp', { name: p.title })}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="adm-btn adm-btn--ghost adm-btn--small"
                  disabled={i === doc.pages.length - 1 || props.busy}
                  onClick={() => props.onMovePage(p.id, 1)}
                  aria-label={t('studio.layers.pageDown', { name: p.title })}
                >
                  ↓
                </button>
                {p.slug !== '' && (
                  <button
                    type="button"
                    className="adm-btn adm-btn--ghost adm-btn--small adm-btn--danger"
                    disabled={props.busy}
                    onClick={() => props.onRemovePage(p.id)}
                  >
                    {t('common.delete')}
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="vx-panel__head">
        <Icon name="layers" size={16} />
        <h2>{t('studio.layers.title', { page: page.title })}</h2>
      </div>
      {page.scene && (
        <button
          type="button"
          className="vx-row vx-row--scene"
          data-layer-row=""
          aria-pressed={selection?.kind === 'scene'}
          onClick={() => props.onSelect({ kind: 'scene' })}
        >
          <Icon name="cube" size={15} />
          <span className="vx-row__main">{t('studio.scene.label')}</span>
          <span className="adm-muted">{t(`studio.scene.preset.${page.scene.preset}`)}</span>
        </button>
      )}
      <ol className="vx-tree adm-list" aria-label={t('studio.layers.sectionList')}>
        {page.sections.map((s, i) => {
          const mobileTop = s.layout?.mobile?.order !== undefined && s.layout.mobile.order < 0;
          const mobileHidden = !!s.layout?.mobile?.hidden;
          const selected = s.id === selectedSectionId;
          const expanded = open[s.id] ?? selected;
          const fields = textFieldsOf(s);
          return (
            <li key={s.id} className="studio__section" data-selected={selected}>
              <div
                className="vx-row vx-row--section"
                data-active={selection?.kind === 'section' && selected}
              >
                <button
                  type="button"
                  className="vx-twisty"
                  aria-label={expanded ? t('studio.layers.collapse') : t('studio.layers.expand')}
                  aria-expanded={expanded}
                  tabIndex={-1}
                  onClick={() => setOpen((o) => ({ ...o, [s.id]: !expanded }))}
                >
                  <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={14} />
                </button>
                <button
                  type="button"
                  className="vx-row__main vx-row__select"
                  data-layer-row=""
                  aria-pressed={selection?.kind === 'section' && selected}
                  aria-expanded={selected}
                  onClick={() => props.onSelect({ kind: 'section', sectionId: s.id })}
                  onKeyDown={(e) => {
                    if (props.readOnly) return;
                    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                      e.preventDefault();
                      props.onMoveSection(s.id, e.key === 'ArrowUp' ? -1 : 1);
                    }
                  }}
                >
                  {labels.section(s)}
                </button>
                <span className="vx-row__badges">
                  {mobileTop && <span className="adm-badge">{t('studio.layers.mobileTop')}</span>}
                  {mobileHidden && (
                    <span className="adm-badge">{t('studio.layers.mobileHidden')}</span>
                  )}
                </span>
              </div>
              {selected && !props.readOnly && (
                <div className="vx-row__actions">
                  <button
                    type="button"
                    className="adm-btn adm-btn--ghost adm-btn--small"
                    disabled={i === 0 || props.busy}
                    onClick={() => props.onMoveSection(s.id, -1)}
                    aria-label={t('studio.layers.sectionUp', { name: labels.section(s) })}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn--ghost adm-btn--small"
                    disabled={i === page.sections.length - 1 || props.busy}
                    onClick={() => props.onMoveSection(s.id, 1)}
                    aria-label={t('studio.layers.sectionDown', { name: labels.section(s) })}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn--ghost adm-btn--small"
                    disabled={props.busy}
                    onClick={() => props.onToggleMobileTop(s.id)}
                  >
                    {mobileTop ? t('studio.layers.mobileTopUndo') : t('studio.layers.mobileTopDo')}
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn--ghost adm-btn--small"
                    disabled={props.busy}
                    onClick={() => props.onToggleMobileHidden(s.id)}
                  >
                    {mobileHidden ? t('studio.layers.mobileShow') : t('studio.layers.mobileHide')}
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn--ghost adm-btn--small adm-btn--danger"
                    disabled={props.busy}
                    onClick={() => props.onRemoveSection(s.id)}
                  >
                    {t('common.delete')}
                  </button>
                </div>
              )}
              {expanded && fields.length > 0 && (
                <ul
                  className="vx-tree__children"
                  aria-label={t('studio.layers.fields', { name: labels.section(s) })}
                >
                  {fields.map((f) => {
                    const path = f.path.replace(/\.label$/, '');
                    const active =
                      selection?.kind === 'element' &&
                      selection.sectionId === s.id &&
                      (selection.path === f.path || selection.path === path);
                    return (
                      <li key={f.path}>
                        <button
                          type="button"
                          className="vx-row vx-row--field"
                          data-layer-row=""
                          aria-pressed={active}
                          onClick={() =>
                            props.onSelect({
                              kind: 'element',
                              sectionId: s.id,
                              path: /\.(primaryCta|secondaryCta|primary|secondary)\.label$/.test(
                                f.path,
                              )
                                ? path
                                : f.path,
                            })
                          }
                        >
                          <Icon
                            name={/Cta|primary|secondary|submit/.test(f.path) ? 'button' : 'text'}
                            size={14}
                          />
                          <span className="vx-row__main">{t(f.label)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
