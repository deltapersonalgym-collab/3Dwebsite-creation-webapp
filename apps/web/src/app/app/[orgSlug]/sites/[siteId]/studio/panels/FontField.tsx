'use client';

import type { FontFamily } from '@mirai/site-schema';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Popover } from '@/components/Popover';
import { useLocale, useT } from '@/i18n/client';
import {
  deviceStack,
  forHeadingsOnly,
  FONTS_VERSION,
  isWebFont,
  pageLang,
  sampleName,
  SAMPLES,
  setsKanaWide,
} from '@/site-renderer/fonts';
import { useDoc, useStudio } from '../context';
import { fontReady, samplesReady } from './font-ready';
import { creditsOf, FACES } from './typefaces';

/** Passing over a row is not a choice yet, and neither is a row that comes to lie under a resting pointer. */
const LINGER_MS = 150;
/**
 * Longest wait for a typeface before the page changes to it. The list shows the choice at once. Changing
 * earlier would put the page through a typeface of the device.
 */
const PATIENCE_MS = 1000;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * The typeface of the headings or of the text. The list shows each one in itself. It lies over the
 * panel and stays open, so that the page is in sight while somebody tries one after the other.
 */
export function FontField({
  label,
  headings,
  value,
  weight,
  disabled,
  onChange,
}: {
  label: string;
  /** For headings there are more to choose from. */
  headings: boolean;
  value: FontFamily;
  /** The samples come in it. */
  weight: number;
  disabled?: boolean;
  onChange: (font: FontFamily) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const { lang } = useStudio();
  const { source } = useDoc();
  const page = pageLang(source, lang);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  /** Chosen, but its letters are still on the way to the page. */
  const [coming, setComing] = useState<FontFamily | null>(null);
  const last = useRef<FontFamily | null>(null);
  const chosen = coming ?? value;
  const choose = async (font: FontFamily) => {
    if (font === chosen) return;
    last.current = font;
    setComing(font);
    await Promise.race([fontReady(font, page, headings), wait(PATIENCE_MS)]);
    if (last.current !== font) return;
    last.current = null;
    setComing(null);
    if (font !== value) onChange(font);
  };

  const lingering = useRef(0);
  const linger = (font: FontFamily) => {
    clearTimeout(lingering.current);
    lingering.current = window.setTimeout(() => void fontReady(font, page, headings), LINGER_MS);
  };
  useEffect(() => () => clearTimeout(lingering.current), []);

  useLayoutEffect(() => {
    const row = open && list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (row) row.parentElement!.parentElement!.scrollTop = row.offsetTop - row.offsetHeight * 2;
  }, [open]);

  const keys = (e: React.KeyboardEvent) => {
    const rows = [...list.current!.querySelectorAll<HTMLElement>('[role="option"]')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    // The studio moves what is selected on the canvas with the same keys
    e.stopPropagation();
    rows[to]?.focus();
  };

  const credits = isWebFont(chosen) ? creditsOf(chosen, page) : [];
  const face = (font: FontFamily) => (
    <span
      className="vx-face"
      lang={lang}
      aria-hidden="true"
      style={{
        fontFamily: `${isWebFont(font) ? `'${sampleName(font)}', ` : ''}${deviceStack(font, lang)}`,
        fontWeight: weight,
        // As tight as on the page
        fontFeatureSettings: `'palt' ${setsKanaWide(font, headings ? 'headings' : 'text') ? 0 : 1}`,
      }}
    >
      {SAMPLES[lang]}
    </span>
  );

  return (
    <div className="vx-field" data-stacked>
      <span className="vx-field__name" id={`${id}-label`}>
        {label}
      </span>
      <button
        ref={button}
        type="button"
        className="vx-select vx-fontfield"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${id}-label ${id}-name`}
        disabled={disabled}
        onPointerEnter={() => samplesReady(lang, weight)}
        onFocus={() => samplesReady(lang, weight)}
        onClick={() => setOpen((v) => !v)}
      >
        {face(chosen)}
        <span id={`${id}-name`}>{t(`editor.theme.font.${chosen}`)}</span>
      </button>
      {open && (
        <Popover anchor={button} onClose={close} label={label} className="vx-pop--fonts">
          <div ref={list} className="vx-fonts" role="listbox" aria-label={label} onKeyDown={keys}>
            {FACES.map(({ group, fonts }) => {
              const offered = fonts.filter((f) => headings || !forHeadingsOnly(f));
              return (
                offered.length > 0 && (
                  <div key={group} role="group" aria-labelledby={`${id}-${group}`}>
                    <span className="vx-fonts__group" id={`${id}-${group}`}>
                      {t(`panels.design.fonts.${group}`)}
                    </span>
                    {offered.map((font) => (
                      <button
                        key={font}
                        type="button"
                        role="option"
                        className="vx-fonts__row"
                        aria-selected={font === chosen}
                        tabIndex={font === chosen ? 0 : -1}
                        data-autofocus={font === chosen || undefined}
                        onPointerMove={() => linger(font)}
                        onPointerLeave={() => clearTimeout(lingering.current)}
                        onFocus={() => linger(font)}
                        onClick={() => void choose(font)}
                      >
                        {face(font)}
                        <span>{t(`editor.theme.font.${font}`)}</span>
                      </button>
                    ))}
                  </div>
                )
              );
            })}
          </div>
          <div className="vx-fonts__about">
            {isWebFont(chosen) ? (
              <>
                <p>{t('panels.design.fonts.onlyUsed')}</p>
                <details>
                  <summary>
                    {t('panels.design.fonts.source', {
                      fonts: credits.map((c) => c.name).join(locale === 'ja' ? '、' : ', '),
                    })}
                  </summary>
                  <ul>
                    {credits.map((c) => (
                      <li key={c.name}>
                        {c.name} © {c.by}
                      </li>
                    ))}
                  </ul>
                  <a href={`/fonts/${FONTS_VERSION}/licences.txt`} target="_blank" rel="noopener">
                    {t('panels.design.fonts.license')}
                  </a>
                </details>
              </>
            ) : (
              <p>{t('panels.design.fonts.onDevice')}</p>
            )}
          </div>
        </Popover>
      )}
    </div>
  );
}
