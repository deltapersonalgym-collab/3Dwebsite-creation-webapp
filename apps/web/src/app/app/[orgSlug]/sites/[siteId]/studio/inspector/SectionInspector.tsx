'use client';

import { SECTION_VARIANTS, type AssetRef, type EditOp, type Section } from '@mirai/site-schema';
import { useRef, useState, type ReactNode } from 'react';
import { useT } from '@/i18n/client';
import { PHONE_SPACING, SPACING_PX } from '@/site-renderer/spacing';
import { useDoc, useStudio } from '../context';
import {
  BareNumber,
  ColorField,
  Group,
  NumberField,
  paletteOf,
  Segmented,
  SliderField,
  SwitchField,
  type OnChange,
} from '../controls';
import { AssetField } from '../library';
import { Wireframe } from '../panels/wireframes';
import { ContentFields, ElementFields, isHeadingPath } from './content';
import { useSectionEdit } from './fields';

type Style = NonNullable<Section['style']>;
type PhoneKey = keyof NonNullable<Style['mobile']>;

/** Sections whose content is a row of entries with a distance between them, and that distance. */
const GAP: Partial<Record<Section['type'], number>> = {
  hero: 56,
  features: 48,
  cases: 48,
  gallery: 20,
};

/** Reads and writes the style of a section for the device on the canvas. */
function useStyle(section: Section) {
  const { device, canEdit } = useStudio();
  const edit = useSectionEdit(section);
  const phone = device === 'mobile';
  const style: Style = section.style ?? {};
  const write = (key: string, style: object, done: boolean) =>
    edit.change(`style.${key}`, { style }, { done });
  const reset = (path: string) => () => void edit.change(path, {}, { unset: [`style.${path}`] });
  return {
    phone,
    style,
    disabled: !canEdit,
    edit,
    /** Same on every device. */
    both: <K extends Exclude<keyof Style, 'mobile'>>(key: K) => ({
      disabled: !canEdit,
      value: style[key],
      onReset: style[key] === undefined ? undefined : reset(key),
      onChange: ((v, done) => write(key, { [key]: v }, done)) as OnChange<NonNullable<Style[K]>>,
    }),
    /** A phone can have its own. Otherwise it shows what it takes over from the computer. */
    own: <K extends PhoneKey>(key: K) => {
      const mine = phone ? style.mobile?.[key] : style[key];
      return {
        disabled: !canEdit,
        value: mine as Style[K] | undefined,
        onReset: mine === undefined ? undefined : reset(phone ? `mobile.${key}` : key),
        onChange: ((v, done) =>
          write(key, phone ? { mobile: { [key]: v } } : { [key]: v }, done)) as OnChange<
          NonNullable<Style[K]>
        >,
      };
    },
  };
}

/** Everything about a section, or about one element in it followed by the layout around it. */
export function SectionInspector({ section, path }: { section: Section; path: string | null }) {
  const t = useT();
  return (
    <>
      {path ? (
        <div className="vx-group" role="group" aria-label={t('inspector.group.content')}>
          <ElementFields section={section} path={path} />
          {isHeadingPath(path) && <HeadingSize section={section} />}
        </div>
      ) : (
        <Group title={t('inspector.group.content')}>
          <ContentFields section={section} />
        </Group>
      )}
      <Layout section={section} />
      <Spacing section={section} />
      <Surface section={section} />
      {!path && <Devices section={section} />}
    </>
  );
}

function HeadingSize({ section }: { section: Section }) {
  const t = useT();
  const s = useStyle(section);
  const own = s.own('headingScale');
  // A phone does not take over a size it has no room for
  const inherited = s.phone ? Math.min(s.style.headingScale ?? 1, 1.3) : 1;
  return (
    <SliderField
      label={t('inspector.style.headingSize')}
      min={50}
      max={400}
      step={5}
      unit="%"
      {...own}
      placeholder={Math.round(inherited * 100)}
      value={own.value && Math.round(own.value * 100)}
      onChange={(v, done) => own.onChange(v / 100, done)}
    />
  );
}

/** On a phone: what follows is the same on the computer. */
function Shared({ phone, children }: { phone: boolean; children: ReactNode }) {
  const t = useT();
  return phone ? (
    <div className="vx-shared">
      <p className="vx-shared__note">{t('inspector.sharedNote')}</p>
      {children}
    </div>
  ) : (
    children
  );
}

function Layout({ section }: { section: Section }) {
  const t = useT();
  const s = useStyle(section);
  const variants = SECTION_VARIANTS[section.type] ?? [];
  const variant = s.style.variant ?? variants[0];
  const columns = variant === 'grid' || variant === 'masonry';
  const gap = GAP[section.type];
  const min = s.own('minHeight');
  const text = s.own('textAlign');
  const valign = s.own('valign');
  const height = min.value ?? s.style.minHeight ?? 0;
  const centered = section.type === 'cta' && variant !== 'split';
  return (
    <Group title={t('inspector.group.layout')}>
      {variants.length > 1 && <Variants section={section} current={variant!} />}
      {columns && (
        <NumberField
          label={t('inspector.style.columns')}
          min={1}
          max={6}
          placeholder={
            s.phone
              ? variant === 'masonry'
                ? 2
                : 1
              : variant === 'masonry'
                ? 3
                : t('inspector.auto')
          }
          {...s.own('columns')}
        />
      )}
      <Segmented
        label={t('inspector.style.textAlign')}
        {...text}
        value={text.value ?? s.style.textAlign ?? (centered ? 'center' : 'start')}
        options={[
          { value: 'start', label: t('inspector.style.start'), icon: 'textLeft' },
          { value: 'center', label: t('inspector.style.center'), icon: 'textCenter' },
        ]}
        onChange={(v) => text.onChange(v, true)}
      />
      <SliderField
        label={t('inspector.style.minHeight')}
        min={0}
        max={100}
        step={5}
        unit="%"
        placeholder={s.phone ? (s.style.minHeight ?? 0) : 0}
        {...min}
      />
      {height > 0 && (
        <Segmented
          label={t('inspector.style.valign')}
          {...valign}
          value={valign.value ?? s.style.valign ?? 'center'}
          options={[
            { value: 'start', label: t('inspector.style.top'), icon: 'boxTop' },
            { value: 'center', label: t('inspector.style.middle'), icon: 'boxMiddle' },
            { value: 'end', label: t('inspector.style.bottom'), icon: 'boxBottom' },
          ]}
          onChange={(v) => valign.onChange(v, true)}
        />
      )}
      <Shared phone={s.phone}>
        {gap !== undefined && (
          <NumberField
            label={t('inspector.style.gap')}
            min={0}
            max={160}
            step={4}
            unit="px"
            placeholder={gap}
            {...s.both('gap')}
          />
        )}
        {!s.phone && (
          <Segmented
            label={t('inspector.style.align')}
            {...s.both('align')}
            value={s.style.align ?? 'center'}
            options={[
              { value: 'start', label: t('inspector.style.start'), icon: 'boxLeft' },
              { value: 'center', label: t('inspector.style.center'), icon: 'boxCenter' },
              { value: 'end', label: t('inspector.style.end'), icon: 'boxRight' },
            ]}
            onChange={(v) => s.both('align').onChange(v, true)}
          />
        )}
      </Shared>
    </Group>
  );
}

function Variants({
  section,
  current,
}: {
  section: Section;
  current: NonNullable<Style['variant']>;
}) {
  const t = useT();
  const s = useStyle(section);
  const list = SECTION_VARIANTS[section.type] ?? [];
  const row = useRef<HTMLDivElement>(null);
  if (section.type === 'extension_block') return null;
  const choose = (v: NonNullable<Style['variant']>) =>
    // The first arrangement is the one a section has by itself
    v === list[0]
      ? s.edit.change('style.variant', {}, { unset: ['style.variant'] })
      : s.edit.change('style.variant', { style: { variant: v } });
  return (
    <div
      ref={row}
      className="vx-variants"
      role="radiogroup"
      aria-label={t('inspector.style.variant')}
      onKeyDown={(e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        const next = (list.indexOf(current) + step + list.length) % list.length;
        choose(list[next]!);
        row.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
      }}
    >
      {list.map((v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={v === current}
          tabIndex={v === current ? 0 : -1}
          disabled={s.disabled}
          title={t(`panels.variant.${v}` as 'panels.variant.split')}
          aria-label={t(`panels.variant.${v}` as 'panels.variant.split')}
          onClick={() => v !== current && choose(v)}
        >
          <Wireframe type={section.type as never} variant={v} />
        </button>
      ))}
    </div>
  );
}

/** The space around the content, drawn the way it lies. */
function Spacing({ section }: { section: Section }) {
  const t = useT();
  const { source } = useDoc();
  const s = useStyle(section);
  const theme = SPACING_PX[source.theme.spacing];
  const inherited = (key: 'padTop' | 'padBottom') =>
    s.phone ? Math.round((s.style[key] ?? theme) * PHONE_SPACING) : theme;
  return (
    <Group title={t('inspector.group.spacing')}>
      <div className="vx-boxmodel">
        <BareNumber
          className="vx-boxmodel__top"
          label={t('inspector.style.padTop')}
          min={0}
          max={400}
          step={4}
          placeholder={inherited('padTop')}
          {...s.own('padTop')}
        />
        <BareNumber
          className="vx-boxmodel__content"
          label={t('inspector.style.width')}
          min={320}
          max={1920}
          step={10}
          placeholder={t('inspector.style.widthAuto')}
          {...s.both('width')}
        />
        <BareNumber
          className="vx-boxmodel__bottom"
          label={t('inspector.style.padBottom')}
          min={0}
          max={400}
          step={4}
          placeholder={inherited('padBottom')}
          {...s.own('padBottom')}
        />
      </div>
    </Group>
  );
}

function Surface({ section }: { section: Section }) {
  const t = useT();
  const { source } = useDoc();
  const s = useStyle(section);
  const bg = s.style.background;
  // Chosen, but without a picture yet
  const [wantsImage, setWantsImage] = useState(false);
  const kind = wantsImage && bg?.kind !== 'image' ? 'image' : (bg?.kind ?? 'none');
  const palette = paletteOf(source.theme);
  // Remembers the picture and the color while one tries the other kinds
  const [last, setLast] = useState<{ color: string; asset?: AssetRef }>({
    color: source.theme.colors.surface,
  });
  const set = (background: Style['background'], done = true) => {
    if (bg?.kind === 'color') setLast((l) => ({ ...l, color: bg.color }));
    if (bg?.kind === 'image') setLast((l) => ({ ...l, asset: bg.asset }));
    setWantsImage(false);
    return background
      ? s.edit.change('style.background', { style: { background } }, { done })
      : s.edit.change('style.background', {}, { unset: ['style.background'] });
  };
  return (
    <Group title={t('inspector.group.surface')}>
      <Segmented
        label={t('inspector.style.background')}
        value={kind}
        disabled={s.disabled}
        options={[
          { value: 'none', label: t('common.none') },
          { value: 'color', label: t('inspector.style.color') },
          { value: 'image', label: t('inspector.style.image') },
        ]}
        onChange={(k) => {
          if (k === 'none') set(undefined);
          else if (k === 'color') set({ kind: 'color', color: last.color });
          else if (last.asset) set({ kind: 'image', asset: last.asset, dim: 40 });
          else setWantsImage(true);
        }}
      />
      {kind === 'color' && bg?.kind === 'color' && (
        <ColorField
          label={t('inspector.style.color')}
          value={bg.color}
          disabled={s.disabled}
          palette={palette}
          onChange={(color, done) => set({ kind: 'color', color }, done)}
        />
      )}
      {kind === 'image' && (
        <AssetField
          label={t('inspector.style.image')}
          kind="image"
          value={bg?.kind === 'image' ? bg.asset : undefined}
          disabled={s.disabled}
          onChange={(asset) =>
            set(
              asset
                ? { kind: 'image', asset, dim: bg?.kind === 'image' ? (bg.dim ?? 0) : 40 }
                : undefined,
            )
          }
        />
      )}
      {bg?.kind === 'image' && !wantsImage && (
        <SliderField
          label={t('inspector.style.dim')}
          hint={t('inspector.style.dimHint')}
          min={0}
          max={100}
          step={5}
          unit="%"
          value={bg.dim ?? 0}
          disabled={s.disabled}
          onChange={(dim, done) => set({ ...bg, dim }, done)}
        />
      )}
      <ColorField
        label={t('inspector.style.textColor')}
        palette={palette}
        value={s.style.color}
        disabled={s.disabled}
        onChange={(v, done) => s.both('color').onChange(v, done)}
        onClear={() => s.edit.change('style.color', {}, { unset: ['style.color'] })}
      />
    </Group>
  );
}

/** Which devices show the section, and where it stands on a phone. */
function Devices({ section }: { section: Section }) {
  const t = useT();
  const { canEdit, commitSource, pageId } = useStudio();
  const layout = section.layout;
  const set = (device: 'desktop' | 'mobile', hidden: boolean) => {
    const { hidden: _drop, ...rest } = layout?.[device] ?? {};
    const next = hidden ? { ...rest, hidden } : rest;
    const op: EditOp = {
      op: 'set_section_layout',
      pageId,
      sectionId: section.id,
      device,
      layout: Object.keys(next).length ? next : null,
    };
    commitSource([op]);
  };
  return (
    <Group title={t('inspector.group.devices')}>
      <SwitchField
        label={t('inspector.style.onDesktop')}
        value={!layout?.desktop?.hidden}
        disabled={!canEdit}
        onChange={(on) => set('desktop', !on)}
      />
      <SwitchField
        label={t('inspector.style.onPhone')}
        value={!layout?.mobile?.hidden}
        disabled={!canEdit}
        onChange={(on) => set('mobile', !on)}
      />
    </Group>
  );
}
