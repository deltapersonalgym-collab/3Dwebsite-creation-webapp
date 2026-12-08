'use client';

import type { SiteDocument, Theme } from '@mirai/site-schema';
import { useState } from 'react';
import { useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { AssetPicker } from './AssetPicker';
import { partialDiff } from './partial';
import type { Commit } from './studio-types';

const COLOR_LABELS: Record<keyof Theme['colors'], MessageKey> = {
  primary: 'editor.theme.color.primary',
  secondary: 'editor.theme.color.secondary',
  background: 'editor.theme.color.background',
  surface: 'editor.theme.color.surface',
  text: 'editor.theme.color.text',
  mutedText: 'editor.theme.color.mutedText',
};
const FONT_LABELS: Record<Theme['typography']['headingFont'], MessageKey> = {
  gothic: 'editor.theme.font.gothic',
  mincho: 'editor.theme.font.mincho',
  rounded: 'editor.theme.font.rounded',
};
const SPACING_LABELS: Record<Theme['spacing'], MessageKey> = {
  compact: 'editor.theme.spacing.compact',
  regular: 'editor.theme.spacing.regular',
  airy: 'editor.theme.spacing.airy',
};

/** 相対輝度のコントラスト比（WCAG）。文字が読めない配色を知らせる */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

/** ブランドの色・書体・ロゴ・角丸・余白 */
export function ThemeEditor({
  orgId,
  orgSlug,
  doc,
  commit,
  disabled,
  brandLocked = false,
  canManageBrand = false,
  onBrandLock,
}: {
  orgId: string;
  orgSlug: string;
  doc: SiteDocument;
  commit: Commit;
  disabled: boolean;
  /** 色・書体・ロゴの固定中（M09）。角丸・余白は変えられる */
  brandLocked?: boolean;
  canManageBrand?: boolean;
  onBrandLock?: (locked: boolean) => Promise<void>;
}) {
  // t は編集中のテーマなので、文言は tr で引く
  const tr = useT();
  const original = doc.theme;
  const [t, setT] = useState<Theme>(() => structuredClone(original));
  const set = (fn: (x: Theme) => void) =>
    setT((cur) => {
      const next = structuredClone(cur);
      fn(next);
      return next;
    });
  const { changes, unset } = partialDiff(
    original as unknown as Record<string, unknown>,
    t as unknown as Record<string, unknown>,
  );
  const dirty = Object.keys(changes).length > 0 || unset.length > 0;
  const warnings = [
    contrast(t.colors.text, t.colors.background) < 4.5 && tr('editor.theme.warn.textContrast'),
    contrast('#ffffff', t.colors.primary) < 4.5 && tr('editor.theme.warn.buttonContrast'),
    contrast(t.colors.mutedText, t.colors.background) < 4.5 &&
      tr('editor.theme.warn.mutedContrast'),
  ].filter(Boolean) as string[];

  return (
    <form
      className="adm-stack"
      aria-label={tr('editor.theme.formLabel')}
      onSubmit={async (e) => {
        e.preventDefault();
        await commit([{ op: 'update_theme', changes, unset }], tr('editor.theme.summary'));
      }}
    >
      <div className="adm-stack" data-testid="brand-lock">
        {brandLocked && (
          <div role="status" className="adm-alert adm-alert--warn" style={{ fontSize: 13 }}>
            {canManageBrand ? tr('editor.theme.brandLocked') : tr('editor.theme.brandLockedAsk')}
          </div>
        )}
        {canManageBrand && onBrandLock && (
          <label className="adm-row" style={{ fontSize: 13 }}>
            <input
              type="checkbox"
              checked={brandLocked}
              disabled={disabled || dirty}
              onChange={(e) => void onBrandLock(e.target.checked)}
            />
            <span>{tr('editor.theme.brandLock')}</span>
          </label>
        )}
      </div>
      <fieldset
        disabled={brandLocked}
        className="adm-stack"
        style={{ border: 0, padding: 0, margin: 0 }}
        aria-label={tr('editor.theme.brand')}
      >
        <strong>{tr('editor.theme.colors')}</strong>
        {(Object.keys(COLOR_LABELS) as (keyof Theme['colors'])[]).map((k) => (
          <label key={k} className="adm-row" style={{ justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13 }}>{tr(COLOR_LABELS[k])}</span>
            <input
              type="color"
              value={t.colors[k]}
              onChange={(e) => set((x) => void (x.colors[k] = e.target.value))}
              aria-label={tr(COLOR_LABELS[k])}
            />
          </label>
        ))}
        {warnings.map((w) => (
          <div key={w} role="status" className="adm-alert adm-alert--warn" style={{ fontSize: 13 }}>
            {w}
          </div>
        ))}
        <strong>{tr('editor.theme.typography')}</strong>
        <label className="adm-field">
          <span>{tr('editor.theme.headingFont')}</span>
          <select
            value={t.typography.headingFont}
            onChange={(e) =>
              set(
                (x) =>
                  void (x.typography.headingFont = e.target
                    .value as Theme['typography']['headingFont']),
              )
            }
          >
            {Object.entries(FONT_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {tr(v)}
              </option>
            ))}
          </select>
        </label>
        <label className="adm-field">
          <span>{tr('editor.theme.bodyFont')}</span>
          <select
            value={t.typography.bodyFont}
            onChange={(e) =>
              set(
                (x) =>
                  void (x.typography.bodyFont = e.target.value as Theme['typography']['bodyFont']),
              )
            }
          >
            {Object.entries(FONT_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {tr(v)}
              </option>
            ))}
          </select>
        </label>
        <label className="adm-field">
          <span>{tr('editor.theme.baseSize')}</span>
          <input
            type="number"
            min={14}
            max={20}
            value={t.typography.baseSize}
            onChange={(e) =>
              set(
                (x) =>
                  void (x.typography.baseSize = Math.min(
                    20,
                    Math.max(14, Number(e.target.value) || 16),
                  )),
              )
            }
          />
        </label>
      </fieldset>
      <strong>{tr('editor.theme.shape')}</strong>
      <label className="adm-field">
        <span>{tr('editor.theme.radius')}</span>
        <input
          type="number"
          min={0}
          max={32}
          value={t.radius}
          onChange={(e) =>
            set((x) => void (x.radius = Math.min(32, Math.max(0, Number(e.target.value) || 0))))
          }
        />
      </label>
      <label className="adm-field">
        <span>{tr('editor.theme.sectionSpacing')}</span>
        <select
          value={t.spacing}
          onChange={(e) => set((x) => void (x.spacing = e.target.value as Theme['spacing']))}
        >
          {Object.entries(SPACING_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {tr(v)}
            </option>
          ))}
        </select>
      </label>
      <fieldset disabled={brandLocked} style={{ border: 0, padding: 0, margin: 0 }}>
        <AssetPicker
          orgId={orgId}
          orgSlug={orgSlug}
          kind="image"
          label={tr('editor.theme.logo')}
          value={t.logo}
          onChange={(ref) =>
            set((x) => {
              if (ref) x.logo = ref;
              else delete x.logo;
            })
          }
        />
      </fieldset>
      <div className="adm-row">
        <button type="submit" className="adm-btn adm-btn--primary" disabled={!dirty || disabled}>
          {tr('editor.theme.save')}
        </button>
        <button
          type="button"
          className="adm-btn"
          disabled={!dirty}
          onClick={() => setT(structuredClone(original))}
        >
          {tr('common.discard')}
        </button>
      </div>
    </form>
  );
}
