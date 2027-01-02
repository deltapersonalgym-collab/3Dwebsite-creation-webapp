'use client';

import type { EditOp, Theme } from '@mirai/site-schema';
import { useState } from 'react';
import { useT } from '@/i18n/client';
import { nearestWeight, sampleSheet, weightsOf } from '@/site-renderer/fonts';
import { contrast } from '@/site-renderer/tone';
import { useDoc, useStudio } from '../context';
import {
  ColorField,
  Group,
  NumberField,
  paletteOf,
  Segmented,
  SelectField,
  SliderField,
  SwitchField,
  type OnChange,
} from '../controls';
import { AssetField } from '../library';
import { FontField } from './FontField';
import { PALETTES } from './palettes';
import { SiteIconField } from './SiteIcon';

type Colors = Theme['colors'];
const COLORS: (keyof Colors)[] = [
  'primary',
  'secondary',
  'background',
  'surface',
  'text',
  'mutedText',
];

/** Colors, type and shape of the whole site. Every change shows on the canvas while it is made. */
export function ThemePanel() {
  const t = useT();
  const s = useStudio();
  const { source } = useDoc();
  const theme = source.theme;
  const fixed = s.brandLocked;

  /** Changes one value of the theme. The design is the same in every language. */
  const set =
    <T,>(key: string, changes: (v: T) => Record<string, unknown>): OnChange<T> =>
    (v, done) => {
      const ops: EditOp[] = [{ op: 'update_theme', changes: changes(v) }];
      if (done) s.commit(ops);
      else s.type(`theme.${key}`, ops);
    };
  const color = (k: keyof Colors) => set<string>(k, (v) => ({ colors: { [k]: v } }));

  const { colors, typography: type } = theme;
  // A weight from before another typeface was chosen stays in the document and is shown as the nearest
  const weights = weightsOf(type.headingFont, s.lang);
  const headingWeight = nearestWeight(weights, type.headingWeight ?? 700);
  const warnings = [
    contrast(colors.text, colors.background) < 4.5 && t('editor.theme.warn.textContrast'),
    contrast(colors.mutedText, colors.background) < 4.5 && t('editor.theme.warn.mutedContrast'),
  ].filter((w): w is string => !!w);

  return (
    <div className="vx-theme">
      <BrandLock />
      <fieldset disabled={fixed} className="vx-plain" aria-label={t('editor.theme.brand')}>
        <Group title={t('panels.design.palettes')}>
          <ul className="vx-palettes">
            {PALETTES.map((p, i) => (
              <li key={i}>
                <button
                  type="button"
                  className="vx-palette"
                  disabled={fixed}
                  aria-label={t('panels.design.palette', { n: i + 1 })}
                  aria-pressed={COLORS.every((k) => p[k] === colors[k])}
                  onClick={() => s.commit([{ op: 'update_theme', changes: { colors: p } }])}
                >
                  {(['background', 'surface', 'primary', 'text'] as const).map((k) => (
                    <span key={k} style={{ background: p[k] }} />
                  ))}
                </button>
              </li>
            ))}
          </ul>
        </Group>
        <Group title={t('editor.theme.colors')}>
          {COLORS.map((k) => (
            <ColorField
              key={k}
              label={t(`editor.theme.color.${k}`)}
              value={colors[k]}
              palette={paletteOf(theme)}
              disabled={fixed}
              onChange={color(k)}
            />
          ))}
          {warnings.map((w) => (
            <p key={w} role="status" className="vx-note" data-tone="warn">
              {w}
            </p>
          ))}
        </Group>
        <Group title={t('editor.theme.typography')}>
          <link rel="stylesheet" href={sampleSheet(s.lang)} />
          {(['headingFont', 'bodyFont'] as const).map((k) => (
            <FontField
              key={k}
              label={t(`editor.theme.${k}`)}
              headings={k === 'headingFont'}
              value={type[k]}
              weight={k === 'headingFont' ? headingWeight : 400}
              disabled={fixed}
              onChange={(v) =>
                s.commit([{ op: 'update_theme', changes: { typography: { [k]: v } } }])
              }
            />
          ))}
          <SelectField
            label={t('panels.design.headingWeight')}
            value={String(headingWeight)}
            disabled={fixed || weights.length === 1}
            options={weights.map((w) => ({ value: String(w), label: String(w) }))}
            onChange={(v) =>
              s.commit([
                { op: 'update_theme', changes: { typography: { headingWeight: Number(v) } } },
              ])
            }
          />
          <SliderField
            label={t('panels.design.headingScale')}
            value={Math.round((type.headingScale ?? 1) * 100)}
            min={70}
            max={200}
            step={5}
            unit="%"
            disabled={fixed}
            onChange={set('headingScale', (v) => ({ typography: { headingScale: v / 100 } }))}
          />
          <SliderField
            label={t('panels.design.headingTracking')}
            value={Math.round((type.headingTracking ?? 0) * 1000) / 10}
            min={-8}
            max={20}
            step={0.5}
            unit="%"
            disabled={fixed}
            onChange={set('headingTracking', (v) => ({ typography: { headingTracking: v / 100 } }))}
          />
          <NumberField
            label={t('panels.design.baseSize')}
            value={type.baseSize}
            min={14}
            max={20}
            unit="px"
            disabled={fixed}
            onChange={set('baseSize', (v) => ({ typography: { baseSize: v } }))}
          />
        </Group>
        <Group title={t('editor.theme.logo')}>
          <AssetField
            label={t('panels.design.logoFile')}
            kind="image"
            value={theme.logo}
            disabled={fixed}
            onChange={(ref) =>
              s.commit([
                ref
                  ? { op: 'update_theme', changes: { logo: ref } }
                  : { op: 'update_theme', changes: {}, unset: ['logo'] },
              ])
            }
          />
          <SiteIconField disabled={fixed} />
        </Group>
      </fieldset>
      <Group title={t('editor.theme.shape')}>
        <SliderField
          label={t('panels.design.radius')}
          value={theme.radius}
          min={0}
          max={32}
          unit="px"
          onChange={set('radius', (v) => ({ radius: v }))}
        />
        <Segmented
          label={t('editor.theme.sectionSpacing')}
          stacked
          value={theme.spacing}
          options={(['compact', 'regular', 'airy'] as const).map((v) => ({
            value: v,
            label: t(`editor.theme.spacing.${v}`),
          }))}
          onChange={(v) => s.commit([{ op: 'update_theme', changes: { spacing: v } }])}
        />
      </Group>
    </div>
  );
}

/** Owners and admins fix colors, fonts, the logo and the icon. After that neither people nor AI change them. */
function BrandLock() {
  const t = useT();
  const s = useStudio();
  const [busy, setBusy] = useState(false);
  if (!s.canManageBrand && !s.brandLocked) return null;
  const toggle = async (locked: boolean) => {
    setBusy(true);
    try {
      await s.backend.request('site', '/brand-lock', { method: 'PUT', body: { locked } });
      s.setBrandLocked(locked);
    } catch (e) {
      s.fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="vx-lock" data-testid="brand-lock">
      {s.canManageBrand && (
        <SwitchField
          label={t('panels.design.lock')}
          value={s.brandLocked}
          disabled={busy}
          onChange={(v) => void toggle(v)}
        />
      )}
      {s.brandLocked && (
        <p role="status" className="vx-note">
          {t(s.canManageBrand ? 'panels.design.locked' : 'panels.design.lockedAsk')}
        </p>
      )}
    </div>
  );
}
