import { defaultLang, type Cta, type Scene, type Section, type SiteLang } from '@mirai/site-schema';
import { Fragment, type CSSProperties, type ReactNode } from 'react';
import {
  deviceStack,
  fontSheets,
  fontStack,
  isWebFont,
  letterWidth,
  pageLang,
  setsKanaWide,
} from './fonts';
import { actionHref } from './links';
import { phrases, unbroken } from './measure';
import { placement, roomSides, storyLength, widePlace } from './placement';
import { assetKey, objectAssets } from './scene/assets';
import { composeShifts } from './scene/compose';
import { Poster } from './scene/Poster';
import { SceneBlock, type SceneLayout } from './scene/SceneBlock';
import { stillSpots } from './scene/stills';
import { SPACING_PX } from './spacing';
import { LANG_NAMES, SITE_STRINGS, type SiteStrings } from './strings';
import { colorScheme, readableOn } from './tone';
import type { RenderContext } from './types';

const langOf = (ctx: RenderContext): SiteLang => ctx.lang ?? defaultLang(ctx.doc);
const str = (ctx: RenderContext): SiteStrings => SITE_STRINGS[langOf(ctx)];

/** テーマを CSS 変数へ変換する（ブランドの色・書体・余白） */
export function themeStyle(ctx: RenderContext): CSSProperties {
  const t = ctx.doc.theme;
  const { headingFont, bodyFont, headingWeight, headingScale, headingTracking } = t.typography;
  const page = pageLang(ctx.doc, langOf(ctx));
  return {
    '--site-primary': t.colors.primary,
    '--site-on-primary': readableOn(t.colors.primary, '#ffffff'),
    '--site-secondary': t.colors.secondary,
    '--site-bg': t.colors.background,
    '--site-surface': t.colors.surface,
    '--site-text': t.colors.text,
    '--site-muted': t.colors.mutedText,
    '--site-heading-font': fontStack(headingFont, page),
    '--site-body-font': fontStack(bodyFont, page),
    '--site-base-size': `${t.typography.baseSize}px`,
    colorScheme: colorScheme(t.colors.background),
    '--site-radius': `${t.radius}px`,
    '--site-section-gap': `${SPACING_PX[t.spacing]}px`,
    ...(headingWeight ? { '--site-heading-weight': headingWeight } : {}),
    ...(headingScale ? { '--site-heading-scale': headingScale } : {}),
    ...(headingTracking !== undefined ? { '--site-heading-tracking': `${headingTracking}em` } : {}),
    ...(setsKanaWide(headingFont, 'headings') ? { '--site-heading-kana': "'palt' 0" } : {}),
    ...(setsKanaWide(bodyFont, 'text') ? {} : { '--site-body-kana': "'palt'" }),
    // What visitors write is in no typeface that was cut to the letters of the page
    ...(isWebFont(bodyFont) ? { '--site-field-font': deviceStack(bodyFont, page.lang) } : {}),
  } as CSSProperties;
}

/** 制作スタジオのキャンバスだけに付ける目印（公開版・公開前プレビューには出さない） */
function ed(ctx: RenderContext, path: string): Record<string, string> {
  return ctx.editing ? { 'data-vx-path': path } : {};
}
/** Marks a picture for the studio. It is selected like a text but exchanged instead of typed. */
function edImage(ctx: RenderContext, path: string): Record<string, string> {
  return ctx.editing ? { 'data-vx-path': path, 'data-vx-image': '' } : {};
}

/** 複数行の文章：キャンバスでは1つの目印でまとめる */
function Multi({ ctx, path, text }: { ctx: RenderContext; path: string; text: string }) {
  if (!ctx.editing) return <Paragraphs text={text} />;
  return (
    <div data-vx-path={path} data-vx-multiline="">
      <Paragraphs text={text} />
    </div>
  );
}

function ctaHref(cta: Cta, ctx: RenderContext): string {
  return actionHref(cta.action, ctx);
}

function CtaLink({
  cta,
  ctx,
  variant,
  path,
}: {
  cta: Cta;
  ctx: RenderContext;
  variant: 'primary' | 'secondary';
  /** 部品の中の項目（例 props.primaryCta）。キャンバスの選択・並べ替えに使う */
  path?: string;
}) {
  const external = cta.action.type === 'url';
  return (
    <a
      className={`site-btn site-btn--${variant}`}
      href={ctaHref(cta, ctx)}
      {...(external ? { rel: 'noopener', target: '_blank' } : {})}
      {...(ctx.editing && path ? { 'data-vx-cta': path, 'data-vx-path': `${path}.label` } : {})}
    >
      {cta.label}
    </a>
  );
}

function Paragraphs({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/\n{2,}/)
        .filter((p) => p.trim())
        .map((p, i) => (
          <p key={i}>
            {p.split('\n').map((line, j, all) => (
              <span key={j}>
                {line}
                {j < all.length - 1 && <br />}
              </span>
            ))}
          </p>
        ))}
    </>
  );
}

/** 写真の表示幅の目安（srcset から端末に合う版を選ばせる）。スマホの構図（幅640px以下）では画面幅 */
export const IMAGE_SIZES = {
  half: '(max-width: 640px) 100vw, 50vw',
  third: '(max-width: 640px) 100vw, 33vw',
  full: '100vw',
  logo: '160px',
} as const;

function Figure({
  src,
  srcSet,
  sizes,
  priority,
  alt,
  illustrative,
  illustrativeText,
  marks,
}: {
  src: string | null;
  srcSet?: string | null;
  sizes: string;
  /** 最初の画面に入る写真（遅延読み込みにせず、先に読む） */
  priority?: boolean;
  alt: string;
  illustrative?: boolean;
  illustrativeText?: string;
  marks?: Record<string, string>;
}) {
  if (!src) return null;
  return (
    <figure className="site-figure">
      {/* 素材は組織ごとの配信URLから読むため next/image の最適化は使わない */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        srcSet={srcSet ?? undefined}
        sizes={srcSet ? sizes : undefined}
        alt={alt}
        loading={priority ? undefined : 'lazy'}
        fetchPriority={priority ? 'high' : undefined}
        decoding={priority ? undefined : 'async'}
        {...marks}
      />
      {illustrative && <figcaption className="site-illustrative">{illustrativeText}</figcaption>}
    </figure>
  );
}

/**
 * The section whose heading is the title (h1) of the page: the first hero, or else the first
 * section with a heading. Extension blocks do not count, because their fallback can be replaced.
 */
export function titleSection(sections: Section[]): string | null {
  const titled = (s: Section) =>
    s.type !== 'extension_block' && 'heading' in s.props && !!s.props.heading;
  return (sections.find((s) => s.type === 'hero') ?? sections.find(titled))?.id ?? null;
}

function Heading({
  text,
  title,
  ctx,
  className = 'site-heading',
  fit,
}: {
  text: string | undefined;
  title: boolean;
  ctx: RenderContext;
  className?: string;
  /**
   * Large type gives way before a phrase is cut in two (--fit in site.css). `false`: it has the size that
   * somebody chose, where a phrase may be wider than the line. Undefined: type that has room for one.
   */
  fit?: boolean;
}) {
  const Tag = title ? 'h1' : 'h2';
  const { headingFont, headingTracking = 0.01 } = ctx.doc.theme.typography;
  const lang = langOf(ctx);
  const { widest = 0, whole = false } = text
    ? unbroken(text, lang, headingTracking, letterWidth(headingFont))
    : {};
  const keeps = whole && lang === 'ja' && fit !== false;
  return text ? (
    <Tag
      className={className}
      style={fit && widest ? ({ '--fit': +widest.toFixed(2) } as CSSProperties) : undefined}
      data-whole={keeps || undefined}
      {...ed(ctx, 'props.heading')}
    >
      {/* Where phrases are kept whole, Safari breaks at a mark only, and not after a comma */}
      {keeps
        ? phrases(text).map((phrase, i) => (
            <Fragment key={i}>
              {i > 0 && <wbr />}
              {phrase}
            </Fragment>
          ))
        : text}
    </Tag>
  ) : null;
}

function SectionBody({
  section,
  ctx,
  first,
  title,
}: {
  section: Section;
  ctx: RenderContext;
  /** ページの最初のセクション（写真を先に読む） */
  first: boolean;
  /** Its heading names the page. */
  title: boolean;
}): ReactNode {
  switch (section.type) {
    case 'hero': {
      const p = section.props;
      return (
        <div className="site-hero" data-media={p.media ? '' : undefined}>
          <div className="site-hero__text">
            {p.eyebrow && (
              <p className="site-eyebrow" {...ed(ctx, 'props.eyebrow')}>
                {p.eyebrow}
              </p>
            )}
            <Heading
              text={p.heading}
              title={title}
              ctx={ctx}
              className="site-hero__heading"
              // Not against a size that somebody chose
              fit={!section.style?.headingScale}
            />
            {p.subheading && (
              <p className="site-hero__sub" {...ed(ctx, 'props.subheading')}>
                {p.subheading}
              </p>
            )}
            {(p.primaryCta || p.secondaryCta) && (
              <div className="site-actions" {...(ctx.editing ? { 'data-vx-actions': '' } : {})}>
                {p.primaryCta && (
                  <CtaLink cta={p.primaryCta} ctx={ctx} variant="primary" path="props.primaryCta" />
                )}
                {p.secondaryCta && (
                  <CtaLink
                    cta={p.secondaryCta}
                    ctx={ctx}
                    variant="secondary"
                    path="props.secondaryCta"
                  />
                )}
              </div>
            )}
          </div>
          {p.overlays?.map((o) => (
            <span
              key={o.id}
              className={`site-overlay site-overlay--${o.tone}`}
              style={
                {
                  '--ox': `${o.box.x}%`,
                  '--oy': `${o.box.y}%`,
                  '--ow': `${o.box.w}%`,
                  '--mx': `${(o.mobileBox ?? o.box).x}%`,
                  '--my': `${(o.mobileBox ?? o.box).y}%`,
                  '--mw': `${(o.mobileBox ?? o.box).w}%`,
                } as CSSProperties
              }
              {...(ctx.editing
                ? { 'data-vx-overlay': o.id, 'data-vx-path': `props.overlays[${o.id}].text` }
                : {})}
            >
              {o.text}
            </span>
          ))}
          {p.media && (
            <Figure
              src={ctx.assetUrl(p.media)}
              srcSet={ctx.assetSrcSet?.(p.media)}
              sizes={IMAGE_SIZES.half}
              priority={first}
              alt=""
              illustrative={ctx.isIllustrative?.(p.media)}
              illustrativeText={str(ctx).illustrative}
              marks={edImage(ctx, 'props.media')}
            />
          )}
        </div>
      );
    }
    case 'text':
      return (
        <>
          <Heading text={section.props.heading} title={title} ctx={ctx} />
          <div className="site-prose">
            <Multi ctx={ctx} path="props.body" text={section.props.body} />
          </div>
        </>
      );
    case 'features':
      return (
        <>
          <Heading text={section.props.heading} title={title} ctx={ctx} />
          <ul className="site-grid">
            {section.props.items.map((it) => (
              <li key={it.id} id={it.id} className="site-item">
                <h3 {...ed(ctx, `props.items[${it.id}].title`)}>{it.title}</h3>
                {it.body && <Multi ctx={ctx} path={`props.items[${it.id}].body`} text={it.body} />}
              </li>
            ))}
          </ul>
        </>
      );
    case 'specs':
      return (
        <>
          <Heading text={section.props.heading} title={title} ctx={ctx} />
          <div className="site-table-wrap">
            <table className="site-specs">
              <tbody>
                {section.props.rows.map((r) => (
                  <tr key={r.id} id={r.id}>
                    <th scope="row" {...ed(ctx, `props.rows[${r.id}].label`)}>
                      {r.label}
                    </th>
                    <td {...ed(ctx, `props.rows[${r.id}].value`)}>{r.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {section.props.note && (
            <p className="site-note" {...ed(ctx, 'props.note')}>
              {section.props.note}
            </p>
          )}
        </>
      );
    case 'gallery':
      return (
        <>
          <Heading text={section.props.heading} title={title} ctx={ctx} />
          <div className="site-gallery">
            {section.props.images.map((img) => (
              <figure key={img.id} className="site-figure">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={ctx.assetUrl(img.asset) ?? ''}
                  srcSet={ctx.assetSrcSet?.(img.asset) ?? undefined}
                  sizes={ctx.assetSrcSet?.(img.asset) ? IMAGE_SIZES.third : undefined}
                  alt={img.alt}
                  loading="lazy"
                  decoding="async"
                  {...edImage(ctx, `props.images[${img.id}].asset`)}
                />
                {(img.caption || ctx.isIllustrative?.(img.asset)) && (
                  <figcaption>
                    {ctx.editing && img.caption ? (
                      <span {...ed(ctx, `props.images[${img.id}].caption`)}>{img.caption}</span>
                    ) : (
                      img.caption
                    )}
                    {ctx.isIllustrative?.(img.asset) && (
                      <span className="site-illustrative">{str(ctx).illustrative}</span>
                    )}
                  </figcaption>
                )}
              </figure>
            ))}
          </div>
        </>
      );
    case 'cases':
      return (
        <>
          <Heading text={section.props.heading} title={title} ctx={ctx} />
          <ul className="site-grid">
            {section.props.items.map((it) => (
              <li key={it.id} id={it.id} className="site-item">
                {it.image && (
                  <Figure
                    src={ctx.assetUrl(it.image)}
                    srcSet={ctx.assetSrcSet?.(it.image)}
                    sizes={IMAGE_SIZES.third}
                    alt=""
                    illustrative={ctx.isIllustrative?.(it.image)}
                    illustrativeText={str(ctx).illustrative}
                    marks={edImage(ctx, `props.items[${it.id}].image`)}
                  />
                )}
                {it.pageId ? (
                  <h3>
                    <a href={ctx.pageHref(it.pageId)} {...ed(ctx, `props.items[${it.id}].title`)}>
                      {it.title}
                    </a>
                  </h3>
                ) : (
                  <h3 {...ed(ctx, `props.items[${it.id}].title`)}>{it.title}</h3>
                )}
                <Multi ctx={ctx} path={`props.items[${it.id}].summary`} text={it.summary} />
              </li>
            ))}
          </ul>
        </>
      );
    case 'cta':
      return (
        <div className="site-cta">
          <Heading text={section.props.heading} title={title} ctx={ctx} />
          {section.props.body && <Multi ctx={ctx} path="props.body" text={section.props.body} />}
          <div className="site-actions" {...(ctx.editing ? { 'data-vx-actions': '' } : {})}>
            <CtaLink cta={section.props.primary} ctx={ctx} variant="primary" path="props.primary" />
            {section.props.secondary && (
              <CtaLink
                cta={section.props.secondary}
                ctx={ctx}
                variant="secondary"
                path="props.secondary"
              />
            )}
          </div>
        </div>
      );
    case 'contact_form': {
      const p = section.props;
      const action = ctx.mode === 'published' ? ctx.formAction?.(section.id) : undefined;
      // 公開版で送信先がないときは、送れないことを明示して送信させない
      const unavailable = ctx.mode === 'published' && !action;
      return (
        <div className="site-form-wrap">
          <div className="site-form-intro">
            <Heading text={p.heading} title={title} ctx={ctx} />
            {p.body && <Multi ctx={ctx} path="props.body" text={p.body} />}
          </div>
          <form className="site-form" method="post" action={action} data-section-id={section.id}>
            {action && (
              // 自動送信の判定用（人には見えず、読み上げ・タブ移動の対象にもしない）
              <div className="site-hp" aria-hidden="true">
                <label>
                  {str(ctx).honeypot}
                  <input name="_hp" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
                </label>
              </div>
            )}
            {p.fields.map((f) => {
              const id = `${section.id}-${f.name}`;
              const label = (
                <label htmlFor={id}>
                  {f.label}
                  {f.required && <span className="site-required">{str(ctx).required}</span>}
                </label>
              );
              if (f.type === 'checkbox') {
                return (
                  <div key={f.id} className="site-field site-field--check">
                    <input id={id} name={f.name} type="checkbox" required={f.required} />
                    {label}
                  </div>
                );
              }
              return (
                <div key={f.id} className="site-field">
                  {label}
                  {f.type === 'textarea' ? (
                    <textarea id={id} name={f.name} required={f.required} rows={5} />
                  ) : f.type === 'select' ? (
                    <select id={id} name={f.name} required={f.required} defaultValue="">
                      <option value="" disabled>
                        {str(ctx).select}
                      </option>
                      {f.options?.map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={id}
                      name={f.name}
                      type={f.type}
                      required={f.required}
                      autoComplete={
                        f.type === 'email'
                          ? 'email'
                          : f.type === 'tel'
                            ? 'tel'
                            : f.name === 'name'
                              ? 'name'
                              : undefined
                      }
                    />
                  )}
                </div>
              );
            })}
            <button
              type={ctx.mode === 'published' && action ? 'submit' : 'button'}
              className="site-btn site-btn--primary"
              disabled={unavailable}
            >
              {p.submitLabel}
            </button>
            {ctx.mode === 'preview' && <p className="site-note">{str(ctx).previewNoSubmit}</p>}
            {unavailable && <p className="site-note">{str(ctx).formUnavailable}</p>}
          </form>
        </div>
      );
    }
    case 'extension_block': {
      // 公開版では配信のときに、導入済み・有効な拡張の枠をこの中に差し込み、代わりの表示を隠す
      // （目印の属性の書式は server/extensions/blocks.ts の差し込みと合わせる）
      const p = section.props;
      return (
        <div className="site-ext" data-voxigon-ext={section.id}>
          {ctx.mode === 'preview' && (
            <p className="site-note">{str(ctx).extensionPreview(p.name)}</p>
          )}
          <div className="site-ext-fallback" data-voxigon-fallback={section.id}>
            {p.fallback.heading && <h2 className="site-heading">{p.fallback.heading}</h2>}
            {p.fallback.text && <Paragraphs text={p.fallback.text} />}
            {p.fallback.link && (
              <div className="site-actions">
                <CtaLink cta={p.fallback.link} ctx={ctx} variant="secondary" />
              </div>
            )}
          </div>
        </div>
      );
    }
    case 'faq':
      return (
        <>
          <Heading text={section.props.heading} title={title} ctx={ctx} />
          <div className="site-faq">
            {section.props.items.map((it) => (
              <details key={it.id} id={it.id} {...(ctx.editing ? { open: true } : {})}>
                <summary {...ed(ctx, `props.items[${it.id}].question`)}>{it.question}</summary>
                <Multi ctx={ctx} path={`props.items[${it.id}].answer`} text={it.answer} />
              </details>
            ))}
          </div>
        </>
      );
  }
}

const px = (n: number | undefined) => (n === undefined ? undefined : `${n}px`);
/** Share of the screen height. The studio replaces the unit with the height of the shown device. */
const screens = (n: number | undefined) =>
  n === undefined ? undefined : `calc(${n} * var(--site-vh, 1svh))`;

/** Colors for text on a background other than the page's. */
function tone(
  ctx: RenderContext,
  background: string,
  color?: string,
  name: 'site' | 'over' = 'site',
): Record<string, string> {
  const c = ctx.doc.theme.colors;
  const text = color ?? readableOn(background, c.text);
  return {
    [`--${name}-text`]: text,
    [`--${name}-muted`]:
      text === c.text ? c.mutedText : `color-mix(in srgb, ${text} 74%, ${background})`,
    [`--${name}-bg`]: background,
  };
}

/** Box model, surface and arrangement of a section as attributes and CSS variables. */
function sectionAttrs(
  section: Section,
  ctx: RenderContext,
): {
  className: string;
  style?: CSSProperties;
} & Record<`data-${string}`, string | undefined> {
  const classes = ['site-section', `site-section--${section.type}`];
  if (section.layout?.mobile?.hidden) classes.push('site-hide-mobile');
  if (section.layout?.desktop?.hidden) classes.push('site-hide-desktop');
  const s = section.style;
  const bg = s?.background;
  const surface =
    bg?.kind === 'color'
      ? { ...tone(ctx, bg.color, s?.color), background: bg.color }
      : bg?.kind === 'image'
        ? tone(ctx, (bg.dim ?? 0) >= 30 ? '#000000' : ctx.doc.theme.colors.background, s?.color)
        : s?.color
          ? { '--site-text': s.color }
          : {};
  const vars: Record<string, string | number | undefined> = {
    ...surface,
    '--site-mobile-order': section.layout?.mobile?.order,
    '--pt': px(s?.padTop),
    '--pb': px(s?.padBottom),
    '--w': px(s?.width),
    '--gap': px(s?.gap),
    '--cols': s?.columns,
    '--mh': screens(s?.minHeight),
    '--hs': s?.headingScale,
    '--va': s?.valign,
    '--va-m': s?.mobile?.valign,
    '--pt-m': px(s?.mobile?.padTop),
    '--pb-m': px(s?.mobile?.padBottom),
    '--cols-m': s?.mobile?.columns,
    '--mh-m': screens(s?.mobile?.minHeight),
    '--hs-m': s?.mobile?.headingScale,
  };
  const used = Object.entries(vars).filter(([, v]) => v !== undefined);
  return {
    className: classes.join(' '),
    style: used.length ? (Object.fromEntries(used) as CSSProperties) : undefined,
    'data-variant': s?.variant,
    'data-align': s?.align,
    'data-text': s?.textAlign,
    'data-text-m': s?.mobile?.textAlign,
    'data-cols': s?.columns ? '' : undefined,
  };
}

/** Picture behind a section's content. */
function SectionPicture({ section, ctx }: { section: Section; ctx: RenderContext }) {
  const bg = section.style?.background;
  const src = bg?.kind === 'image' ? ctx.assetUrl(bg.asset) : null;
  if (bg?.kind !== 'image' || !src) return null;
  const srcSet = ctx.assetSrcSet?.(bg.asset) ?? undefined;
  return (
    <div className="site-section__picture" aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        srcSet={srcSet}
        sizes={srcSet ? '100vw' : undefined}
        alt=""
        loading="lazy"
        decoding="async"
      />
      {!!bg.dim && <span style={{ opacity: bg.dim / 100 }} />}
    </div>
  );
}

export interface SitePageProps {
  ctx: RenderContext;
}

/** 3D演出の枠へ渡す値（クライアント部品へ渡せるよう、関数ではなく解決済みの値にする） */
function sceneProps(
  scene: Scene,
  ctx: RenderContext,
  layout: SceneLayout,
  split: boolean,
  front: Section[],
) {
  const t = ctx.doc.theme.colors;
  const assets: Record<string, string> = {};
  for (const ref of objectAssets(scene)) {
    const url = ctx.textureUrl?.(ref) ?? ctx.assetUrl(ref);
    if (url) assets[assetKey(ref)] = url;
  }
  // Nothing of the customer's own in view: the page says that the picture is an illustration
  const own = scene.model
    ? !(ctx.isIllustrative?.(scene.model.asset) ?? false)
    : (scene.objects ?? []).some((o) => !o.hidden);
  const hotspotHrefs: Record<string, string> = {};
  for (const h of scene.hotspots ?? [])
    if (h.target) hotspotHrefs[h.id] = actionHref(h.target, ctx);
  return {
    scene,
    modelUrl: scene.model ? ctx.assetUrl(scene.model.asset) : null,
    ...(Object.keys(assets).length ? { assets } : {}),
    ...(layout === 'block' ? {} : { layout, shifts: composeShifts(scene, front, ctx.led) }),
    posterUrl: scene.fallbackImage ? ctx.assetUrl(scene.fallbackImage) : null,
    posterSrcSet: scene.fallbackImage ? (ctx.assetSrcSet?.(scene.fallbackImage) ?? null) : null,
    posterSizes: split ? IMAGE_SIZES.half : IMAGE_SIZES.full,
    ...(scene.fallbackImage ? {} : { stills: ctx.stills?.(scene.id) ?? null }),
    ...(ctx.sample ? { lazy: true } : ctx.framed || ctx.editing ? { scaled: true } : {}),
    illustrative: !own,
    hotspotHrefs,
    colors: { primary: t.primary, surface: t.surface, text: t.text },
    preview: ctx.mode === 'preview',
    strings: str(ctx).scene,
  };
}

/** 縮小表示用：3Dを読み込まず、代替画像か仮の形だけを描く（サイト一覧のカード） */
function ScenePoster(props: ReturnType<typeof sceneProps>) {
  return (
    <div
      className={`site-scene site-scene--${props.scene.preset}`}
      data-layout={props.layout ?? 'block'}
      data-scene-preset={props.scene.preset}
      data-scene-state="poster"
      style={
        props.scene.background.transparent
          ? undefined
          : ({ '--scene-bg': props.scene.background.color } as CSSProperties)
      }
    >
      <div className="site-scene__viewport">
        <div className="site-scene__stage">
          <Poster
            image={props.posterUrl}
            stills={props.stills}
            at={stillSpots(props.scene, props.shifts)}
            narrow={false}
            lazy
          />
        </div>
      </div>
    </div>
  );
}

/** JSON を <script> 内に安全に埋め込む（</script> などで抜け出せないようにする） */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** 3D演出の枠。公開ビルドでは目印（display: contents）と初期値を付け、実行ファイルが同じ部品で引き継ぐ */
function SceneSlot({
  scene,
  ctx,
  split = false,
  upright = false,
  layout = 'block',
  front = [],
}: {
  scene: Scene;
  ctx: RenderContext;
  split?: boolean;
  upright?: boolean;
  layout?: SceneLayout;
  /** Sections that stand in front of the scene. */
  front?: Section[];
}) {
  const props = { ...sceneProps(scene, ctx, layout, split, front), ...(upright && { upright }) };
  if (ctx.thumbnail) return <ScenePoster {...props} />;
  if (!ctx.islands)
    return <SceneBlock {...props} onEngine={ctx.onEngine} onStep={ctx.onStep} still={ctx.still} />;
  return (
    <>
      <div className="site-island" data-voxigon-island="scene">
        <SceneBlock {...props} />
      </div>
      <script
        type="application/json"
        data-voxigon-island-props=""
        dangerouslySetInnerHTML={{ __html: scriptJson(props) }}
      />
    </>
  );
}

function MenuIcon({ close = false }: { close?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
    >
      <path d={close ? 'M6 6l12 12M18 6L6 18' : 'M4 8.5h16M4 15.5h16'} />
    </svg>
  );
}

function SiteHeader({ ctx }: { ctx: RenderContext }) {
  const { doc, page } = ctx;
  const logo = doc.theme.logo ? ctx.assetUrl(doc.theme.logo) : null;
  const logoSet = doc.theme.logo ? ctx.assetSrcSet?.(doc.theme.logo) : null;
  const items = doc.navigation.items;
  return (
    <header className="site-header">
      <a
        className="site-brand"
        href={ctx.pageHref(doc.pages.find((p) => p.slug === '')?.id ?? page.id)}
      >
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logo}
            srcSet={logoSet ?? undefined}
            sizes={logoSet ? IMAGE_SIZES.logo : undefined}
            alt={doc.meta.name}
            height={32}
          />
        ) : (
          doc.meta.name
        )}
      </a>
      {ctx.languages && ctx.languages.length > 1 && (
        <nav className="site-langs" aria-label={str(ctx).langNav}>
          <ul>
            {ctx.languages.map((l) => (
              <li key={l.lang}>
                <a
                  href={l.href}
                  hrefLang={l.lang}
                  lang={l.lang}
                  aria-current={l.lang === langOf(ctx) ? 'true' : undefined}
                >
                  {LANG_NAMES[l.lang]}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {items.length > 0 && (
        <>
          {/* On phones the menu opens as a popover, which needs no script */}
          <button
            type="button"
            className="site-menu-button"
            aria-label={str(ctx).openMenu}
            {...(ctx.editing || ctx.framed ? {} : { popoverTarget: 'site-menu' })}
          >
            <MenuIcon />
          </button>
          <nav
            id="site-menu"
            className="site-menu"
            aria-label={str(ctx).siteNav}
            {...(ctx.editing || ctx.framed ? {} : { popover: 'auto' as const })}
          >
            {/* The open menu covers the button that opened it */}
            <button
              type="button"
              className="site-menu-close"
              aria-label={str(ctx).closeMenu}
              {...(ctx.editing || ctx.framed
                ? {}
                : { popoverTarget: 'site-menu', popoverTargetAction: 'hide' as const })}
            >
              <MenuIcon close />
            </button>
            <ul className="site-nav">
              {items.map((n) => (
                <li key={n.id}>
                  <a
                    href={ctx.pageHref(n.pageId)}
                    aria-current={n.pageId === page.id ? 'page' : undefined}
                  >
                    {n.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </>
      )}
    </header>
  );
}

/** サイトの1ページを描画する。重要な文・リンク・フォームはすべて HTML として出力する。 */
export function SitePage({ ctx }: SitePageProps) {
  const { doc, page } = ctx;
  const scene = page.scene;
  const place = scene ? placement(scene, page.sections, ctx.led) : null;
  const lead = place === 'story' ? storyLength(scene!, page.sections) : place ? 1 : 0;
  const wide = scene && widePlace(scene, page.sections);
  const ground =
    scene && (place === 'backdrop' || place === 'story')
      ? scene.background.transparent
        ? doc.theme.colors.background
        : scene.background.color
      : undefined;
  // Text over the 3D takes a color that reads on the scene's own background
  const over = ground && tone(ctx, ground);
  // Where only one kind of screen has text over the 3D, site.css gives it these colors. The other one keeps the page's
  const only = wide ? 'phone' : ground && scene?.display.mobile !== 'backdrop' ? 'wide' : undefined;
  const held = only && ground && tone(ctx, ground, undefined, 'over');

  // Inside another page (studio, template, thumbnail) that page has the landmark and the way to it
  const inside = ctx.editing || ctx.framed || ctx.thumbnail || ctx.bare;
  // On an upright tablet the subject would be small beside its text. A page that fills the window is
  // arranged there as on a phone
  const rooms = scene ? roomSides(scene, page.sections, ctx.led) : {};
  const upright =
    (inside && !ctx.whole) || scene?.display.mobile !== 'backdrop' || wide
      ? undefined
      : place === 'story'
        ? ''
        : rooms.phone;

  const title = ctx.part ? null : titleSection(page.sections);
  const render = (section: Section, i: number) => (
    <section
      key={section.id}
      id={section.id}
      {...sectionAttrs(section, ctx)}
      {...(ctx.editing ? { 'data-vx-section': section.type } : {})}
    >
      <SectionPicture section={section} ctx={ctx} />
      <div className="site-container">
        <SectionBody section={section} ctx={ctx} first={i === 0} title={section.id === title} />
      </div>
    </section>
  );
  /** A wrapper around the first section moves with it when phones show another order. */
  const order = (section: Section) =>
    (section.layout?.mobile?.order === undefined
      ? {}
      : { '--site-mobile-order': section.layout.mobile.order }) as CSSProperties;

  // The words of an explainer stand beside its 3D, on the same background. They have the color of the page as long as
  // that can be read there
  const { text } = doc.theme.colors;
  const words = (scene?.preset === 'scroll_explainer' &&
    !scene.background.transparent &&
    readableOn(scene.background.color, text) !== text &&
    tone(ctx, scene.background.color)) as CSSProperties | false;
  const [first, rest] = [page.sections.slice(0, lead), page.sections.slice(lead)];
  let head: ReactNode = first.map(render);
  if (scene && place === 'split')
    head = (
      <div className="site-split" style={order(first[0]!)}>
        {first.map(render)}
        <SceneSlot scene={scene} ctx={ctx} split />
      </div>
    );
  else if (scene && place === 'after')
    head = (
      <Fragment>
        {first.map(render)}
        <div className="site-scene-after" style={{ ...words, ...order(first[0]!) }}>
          <SceneSlot scene={scene} ctx={ctx} />
        </div>
      </Fragment>
    );
  else if (scene && (place === 'backdrop' || place === 'story'))
    head = (
      <div
        className={place === 'story' ? 'site-story' : 'site-stage'}
        data-desktop={scene.display.desktop}
        data-mobile={scene.display.mobile}
        data-wide={wide}
        data-over={only}
        data-room={rooms.phone}
        data-room-wide={rooms.wide}
        data-upright={upright}
        style={
          {
            ...((held ?? over) as object),
            ...order(first[0]!),
            '--scene-h': screens(first[0]!.style?.minHeight ?? scene.display.height ?? 100),
            '--scene-h-m': screens(
              first[0]!.style?.mobile?.minHeight ??
                first[0]!.style?.minHeight ??
                scene.display.height ??
                100,
            ),
          } as CSSProperties
        }
      >
        <div className={place === 'story' ? 'site-story__layer' : 'site-stage__layer'}>
          <SceneSlot
            scene={scene}
            ctx={ctx}
            split={wide === 'split'}
            layout={place}
            front={first}
            upright={upright !== undefined}
          />
        </div>
        {first.map(render)}
      </div>
    );

  const Main = inside ? 'div' : 'main';
  const root = (
    <div
      className="site-root"
      style={themeStyle(ctx)}
      data-page-id={page.id}
      data-scene-layout={place === 'after' ? scene!.preset : (place ?? undefined)}
      data-header={ground && !wide ? 'over' : undefined}
      lang={langOf(ctx)}
    >
      {!inside && (
        <a className="site-skip" href="#site-main">
          {str(ctx).skip}
        </a>
      )}
      {!ctx.bare && (
        <div
          className="site-top"
          data-over={wide && 'phone'}
          style={(wide ? held : over) as CSSProperties | undefined}
        >
          <SiteHeader ctx={ctx} />
        </div>
      )}
      <Main id={inside ? undefined : 'site-main'} className="site-main">
        {!title && !ctx.part && <h1 className="site-visually-hidden">{page.title}</h1>}
        {scene && place === 'top' && <SceneSlot scene={scene} ctx={ctx} />}
        <div className="site-sections">
          {head}
          {rest.map((s, i) => render(s, i + lead))}
        </div>
      </Main>
      {!ctx.bare && (
        <footer className="site-footer">
          <div className="site-container">
            <p>{str(ctx).copyright(doc.meta.name)}</p>
          </div>
        </footer>
      )}
    </div>
  );
  // A published page has its typefaces in the head, cut to its letters (server/publish/fonts.ts)
  const sheets = ctx.mode === 'published' || ctx.typeset ? [] : fontSheets(doc, langOf(ctx));
  // Always in this form: a canvas would build the page anew, with its 3D, when it gets its first typeface
  return (
    <>
      {sheets.map((href) => (
        <link key={href} rel="stylesheet" href={href} />
      ))}
      {root}
    </>
  );
}
