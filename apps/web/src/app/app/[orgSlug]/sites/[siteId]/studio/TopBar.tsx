'use client';

import type { SiteLang } from '@mirai/site-schema';
import { defaultLang, siteLangs } from '@mirai/site-schema';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { BrandSymbol } from '@/components/Brand';
import { DocumentLink } from '@/components/DocumentLink';
import { Icon } from '@/components/Icon';
import { useFormat, useLocale, useSetLocale, useT } from '@/i18n/client';
import { UI_LOCALE_LABELS, UI_LOCALES } from '@/i18n/locales';
import { inLanguage } from '@/lib/public-pages';
import { useDoc, useStudio } from './context';
import { Segmented } from './controls';
import { useShortcutText } from './panels/KeysPanel';
import { PlaceLink, usePlaces } from './places';
import { MenuButton, type MenuItem } from '@/components/Popover';

/** Languages are always written in themselves. */
export const NATIVE: Record<SiteLang, string> = { ja: '日本語', en: 'English', ko: '한국어' };

/** The bar above the canvas: where you are, what the canvas shows, and what happens to the site. */
export function TopBar() {
  const t = useT();
  const keys = useShortcutText();
  const s = useStudio();
  const { state } = useDoc();
  return (
    <header className="vx-bar">
      <div className="vx-bar__side">
        <Home />
        <SiteMenu />
        <PageMenu />
        <StartMenu />
      </div>
      <div className="vx-bar__middle">
        <Segmented
          bare
          label={t('canvas.bar.device')}
          value={s.device}
          options={[
            { value: 'desktop', label: t('canvas.bar.desktop'), icon: 'desktop' },
            { value: 'mobile', label: t('canvas.bar.phone'), icon: 'mobile' },
          ]}
          onChange={s.setDevice}
        />
        <ZoomMenu />
        <LanguagePicker />
      </div>
      <div className="vx-bar__side vx-bar__side--end">
        <SaveStatus />
        {s.canEdit && (
          <div className="vx-bar__pair" role="group" aria-label={t('canvas.bar.steps')}>
            <button
              type="button"
              className="vx-iconbtn"
              disabled={!state.canUndo}
              aria-label={t('canvas.bar.undo')}
              title={`${t('canvas.bar.undo')} (${keys('mod Z')})`}
              onClick={() => void s.store.undo()}
            >
              <Icon name="undo" />
            </button>
            <button
              type="button"
              className="vx-iconbtn"
              disabled={!state.canRedo}
              aria-label={t('canvas.bar.redo')}
              title={`${t('canvas.bar.redo')} (${keys('mod Shift Z')})`}
              onClick={() => void s.store.redo()}
            >
              <Icon name="redo" />
            </button>
          </div>
        )}
        <button
          type="button"
          className="vx-iconbtn"
          aria-pressed={s.playing}
          aria-label={t('canvas.bar.play')}
          title={`${t('canvas.bar.play')} (P)`}
          onClick={() => s.setPlaying(!s.playing)}
        >
          <Icon name="play" />
        </button>
        <PlaceLink
          to="preview"
          page={usePageShown()}
          className="vx-iconbtn vx-bar__external"
          label={t('canvas.bar.preview')}
        >
          <Icon name="external" />
        </PlaceLink>
        <PlaceLink to="publish" className="vx-btn vx-btn--main">
          {t('canvas.bar.publish')}
        </PlaceLink>
      </div>
    </header>
  );
}

function Home() {
  const t = useT();
  const { home } = useStudio().backend;
  if (!home)
    return (
      <span className="vx-iconbtn vx-bar__home">
        <BrandSymbol size={20} />
      </span>
    );
  const To = home.out ? DocumentLink : Link;
  const label = t(home.out ? 'demo.home' : 'canvas.bar.back');
  return (
    <To href={home.href} className="vx-iconbtn vx-bar__home" aria-label={label} title={label}>
      <BrandSymbol size={20} />
    </To>
  );
}

/** Phones and tablets with fingers alone have none. The menu is only filled in the browser. */
const hasKeyboard = () =>
  typeof window !== 'undefined' && window.matchMedia('(any-pointer: fine)').matches;

function SiteMenu() {
  const t = useT();
  const s = useStudio();
  const { source, doc, page } = useDoc();
  const locale = useLocale();
  const withAccount = useSetLocale();
  const { setLocale = withAccount, legal } = s.backend;
  const place = usePlaces();
  const shown = usePageShown();
  const starts = useStarts();
  const items: MenuItem[] = [
    // What the bar has no room for on a phone
    ...(s.narrow
      ? [
          ...(doc.pages.length > 1
            ? doc.pages.map(
                (p): MenuItem => ({
                  label: p.title,
                  hint: `/${p.slug}`,
                  checked: p.id === page.id,
                  run: () => s.openPage(p.id),
                }),
              )
            : []),
          ...(doc.pages.length > 1 ? ['line' as const] : []),
          { label: t('canvas.bar.preview'), ...place('preview', shown), blank: true },
          ...(starts.length ? [{ label: t('demo.starts.label'), items: starts }] : []),
          'line' as const,
        ]
      : []),
    ...(
      [
        ['facts', 'canvas.menu.facts'],
        ['forms', 'canvas.menu.forms'],
        ['insights', 'canvas.menu.insights'],
        ['extensions', 'canvas.menu.extensions'],
        ['assets', 'canvas.menu.assets'],
      ] as const
    ).map(([to, key]): MenuItem => ({ label: t(key), ...place(to) })),
    ...(setLocale
      ? [
          'line' as const,
          ...UI_LOCALES.map(
            (l): MenuItem => ({
              label: UI_LOCALE_LABELS[l],
              checked: l === locale,
              run: () => void setLocale(l),
            }),
          ),
        ]
      : []),
    ...(hasKeyboard()
      ? [
          'line' as const,
          { label: t('canvas.menu.keys'), hint: '?', run: () => s.openPanel('keys') },
        ]
      : []),
    ...(legal
      ? [
          'line' as const,
          { label: t('demo.terms'), href: inLanguage(locale, legal.terms), blank: true },
          { label: t('demo.privacy'), href: inLanguage(locale, legal.privacy), blank: true },
        ]
      : []),
  ];
  return (
    <MenuButton
      label={t('canvas.bar.site')}
      value={source.meta.name}
      items={items}
      className="vx-bar__menu"
    >
      <span className="vx-bar__name" data-user-content="">
        {source.meta.name}
      </span>
      <Icon name="chevronDown" size={14} />
    </MenuButton>
  );
}

/** Other sites to begin with, while somebody only tries the studio out. */
function useStarts(): MenuItem[] {
  const t = useT();
  const locale = useLocale();
  const { store, backend } = useStudio();
  const { state } = useDoc();
  const { starts } = backend;
  if (!starts) return [];
  return [
    ...starts.templates.map(({ key, name }): MenuItem => {
      const checked = key === starts.current;
      return { label: name[locale], checked, ...(!checked && { href: starts.href(key) }) };
    }),
    'line',
    {
      label: t('demo.starts.again'),
      disabled: state.head.number === 1 && state.save === 'saved',
      run: () => void starts.again(store),
    },
  ];
}

function StartMenu() {
  const t = useT();
  const { narrow } = useStudio();
  const items = useStarts();
  if (narrow || !items.length) return null;
  return (
    <MenuButton
      label={t('demo.starts.label')}
      className="vx-bar__menu vx-bar__menu--start"
      items={items}
    >
      <span>{t('demo.starts.label')}</span>
      <Icon name="chevronDown" size={14} />
    </MenuButton>
  );
}

function PageMenu() {
  const t = useT();
  const s = useStudio();
  const { doc, page } = useDoc();
  if (doc.pages.length < 2) return null;
  return (
    <>
      <span className="vx-bar__slash" aria-hidden="true">
        /
      </span>
      <MenuButton
        label={t('canvas.bar.page')}
        value={page.title}
        className="vx-bar__menu vx-bar__menu--page"
        items={doc.pages.map((p) => ({
          label: p.title,
          hint: `/${p.slug}`,
          checked: p.id === page.id,
          run: () => s.openPage(p.id),
        }))}
      >
        <span className="vx-bar__name" data-user-content="">
          {page.title}
        </span>
        <Icon name="chevronDown" size={14} />
      </MenuButton>
    </>
  );
}

export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;

function ZoomMenu() {
  const t = useT();
  const keys = useShortcutText();
  const { zoom, setZoom, scale } = useStudio();
  const now = `${Math.round(scale * 100)}%`;
  return (
    <MenuButton
      label={t('canvas.bar.zoom')}
      value={now}
      className="vx-bar__menu vx-bar__zoom"
      items={[
        {
          label: t('canvas.bar.fit'),
          hint: keys('mod 0'),
          checked: zoom === 'fit',
          run: () => setZoom('fit'),
        },
        'line',
        ...ZOOM_STEPS.map(
          (z): MenuItem => ({
            label: `${z * 100}%`,
            hint: z === 1 ? keys('mod 1') : undefined,
            checked: zoom === z,
            run: () => setZoom(z),
          }),
        ),
      ]}
    >
      <span>{now}</span>
    </MenuButton>
  );
}

/** The language on the canvas. It only takes room once the site has more than one. */
function LanguagePicker() {
  const t = useT();
  const s = useStudio();
  const { source } = useDoc();
  const langs = siteLangs(source);
  if (langs.length < 2) return null;
  const first = defaultLang(source);
  return (
    <span className="vx-bar__lang" title={t('canvas.bar.languageHint')}>
      <Icon name="globe" size={16} />
      <select
        value={s.lang}
        data-testid="edit-lang"
        aria-label={t('canvas.bar.language')}
        onChange={(e) => s.setLang(e.target.value as SiteLang)}
      >
        {langs.map((l) => (
          <option key={l} value={l} lang={l}>
            {l === first ? t('canvas.bar.sourceLanguage', { lang: NATIVE[l] }) : NATIVE[l]}
          </option>
        ))}
      </select>
      <Icon name="chevronDown" size={12} />
    </span>
  );
}

const NOTHING = () => () => {};

function SaveStatus() {
  const t = useT();
  const format = useFormat();
  const { state } = useDoc();
  const { keeping } = useStudio().backend;
  const read = () => keeping?.get() ?? null;
  const here = useSyncExternalStore(keeping?.subscribe ?? NOTHING, read, read);
  // Saving usually takes a moment. Saying so each time would only flicker
  const [slow, setSlow] = useState(false);
  const saving = state.save === 'saving';
  useEffect(() => {
    if (!saving) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), 600);
    return () => clearTimeout(timer);
  }, [saving]);
  const text =
    state.save === 'saved' || (saving && !slow)
      ? t(here ? `demo.save.${here}` : 'canvas.save.saved')
      : t(`canvas.save.state.${state.save as 'saving' | 'offline' | 'signedOut' | 'conflict'}`);
  return (
    <span
      className="vx-save"
      role="status"
      data-testid="save-state"
      data-state={state.save}
      data-revision={state.head.number}
      title={
        state.savedAt
          ? t('canvas.save.at', {
              when: format.relative(state.savedAt),
              number: state.head.number,
            })
          : t('canvas.save.version', { number: state.head.number })
      }
    >
      {text}
    </span>
  );
}

/** The page on the canvas and its language, if that is not the one the site is written in. */
function usePageShown() {
  const s = useStudio();
  const { page } = useDoc();
  return { slug: page.slug, lang: s.translating ? s.lang : null };
}
