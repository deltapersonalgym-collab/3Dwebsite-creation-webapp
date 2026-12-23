'use client';

import { defaultLang } from '@mirai/site-schema';
import { useT } from '@/i18n/client';
import { fontStack, pageLang } from '@/site-renderer/fonts';
import { initialIcon } from '@/site-renderer/icon';
import { pageTitle } from '@/site-renderer/page-text';
import { useDoc, useStudio } from '../context';
import { AssetField } from '../library';

/** Kana, kanji and hangul fill more of their square than Latin capitals do. */
const FULL = /[\u3040-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

/** The icon of the site: a picture, or the first letter of its name. The tabs show what comes out. */
export function SiteIconField({ disabled }: { disabled: boolean }) {
  const t = useT();
  const s = useStudio();
  const { source } = useDoc();
  const { icon } = source.theme;
  const home = source.pages.find((p) => p.slug === '') ?? source.pages[0]!;
  return (
    <>
      <AssetField
        label={t('panels.design.icon')}
        kind="image"
        value={icon}
        disabled={disabled}
        automatic={{
          name: t('panels.design.iconAuto'),
          detail: t('panels.design.iconFrom'),
          picture: <Picture size={40} />,
        }}
        onChange={(ref) =>
          s.commit([
            ref
              ? { op: 'update_theme', changes: { icon: ref } }
              : { op: 'update_theme', changes: {}, unset: ['icon'] },
          ])
        }
      />
      <div className="vx-tabs" role="img" aria-label={t('panels.design.tab')}>
        {(['light', 'dark'] as const).map((tone) => (
          <span key={tone} className="vx-tabs__bar" data-tone={tone}>
            <span className="vx-tabs__tab">
              <Picture size={16} />
              <span>{pageTitle(source, home)}</span>
            </span>
          </span>
        ))}
      </div>
      {!disabled && <p className="vx-note">{t('panels.design.iconHint')}</p>}
    </>
  );
}

function Picture({ size }: { size: number }) {
  const s = useStudio();
  const { source } = useDoc();
  const { icon } = source.theme;
  const url = icon && s.backend.files.url(icon, true);
  // eslint-disable-next-line @next/next/no-img-element
  if (url) return <img className="vx-siteicon" src={url} alt="" width={size} height={size} />;
  const { letter, background, color, font, weight } = initialIcon(source, defaultLang(source));
  return (
    <span
      className="vx-siteicon"
      style={{
        width: size,
        height: size,
        color,
        background,
        fontFamily: fontStack(font, pageLang(source, s.lang)),
        fontWeight: weight,
        fontSize: size * (letter && FULL.test(letter) ? 0.72 : 0.86),
      }}
    >
      {letter ?? <span className="vx-siteicon__dot" />}
    </span>
  );
}
