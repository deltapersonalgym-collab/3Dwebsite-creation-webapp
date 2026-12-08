import { defaultLang, type Cta, type Scene, type Section, type SiteLang } from '@mirai/site-schema';
import { Fragment, type CSSProperties, type ReactNode } from 'react';
import { actionHref } from './links';
import { SceneBlock } from './scene/SceneBlock';
import { LANG_NAMES, SITE_STRINGS, type SiteStrings } from './strings';
import type { RenderContext } from './types';

const langOf = (ctx: RenderContext): SiteLang => ctx.lang ?? defaultLang(ctx.doc);
const str = (ctx: RenderContext): SiteStrings => SITE_STRINGS[langOf(ctx)];

const FONT_STACKS = {
  gothic:
    "'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Noto Sans JP', 'Yu Gothic', 'Meiryo', sans-serif",
  mincho: "'Hiragino Mincho ProN', 'Noto Serif JP', 'Yu Mincho', serif",
  rounded: "'Hiragino Maru Gothic ProN', 'M PLUS Rounded 1c', 'Noto Sans JP', sans-serif",
} as const;
/**
 * 言語ごとに先に使う書体（韓国語は韓国語の字形、英語は欧文の書体を先に置く。和文の書体の韓国語・欧文の字形にしない）。
 */
const LANG_FONTS: Record<SiteLang, Record<keyof typeof FONT_STACKS, string>> = {
  ja: { gothic: '', mincho: '', rounded: '' },
  en: {
    gothic: "system-ui, -apple-system, 'Segoe UI', 'Helvetica Neue', Arial, ",
    mincho: "Georgia, 'Times New Roman', ",
    rounded: "ui-rounded, 'SF Pro Rounded', system-ui, ",
  },
  ko: {
    gothic: "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', ",
    mincho: "'AppleMyungjo', 'Noto Serif KR', 'Batang', ",
    rounded: "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', ",
  },
};

const SPACING = { compact: '40px', regular: '72px', airy: '112px' } as const;

/** テーマを CSS 変数へ変換する（ブランドの色・書体・余白） */
export function themeStyle(ctx: RenderContext): CSSProperties {
  const t = ctx.doc.theme;
  const lf = LANG_FONTS[langOf(ctx)];
  return {
    '--site-primary': t.colors.primary,
    '--site-secondary': t.colors.secondary,
    '--site-bg': t.colors.background,
    '--site-surface': t.colors.surface,
    '--site-text': t.colors.text,
    '--site-muted': t.colors.mutedText,
    '--site-heading-font': lf[t.typography.headingFont] + FONT_STACKS[t.typography.headingFont],
    '--site-body-font': lf[t.typography.bodyFont] + FONT_STACKS[t.typography.bodyFont],
    '--site-base-size': `${t.typography.baseSize}px`,
    '--site-radius': `${t.radius}px`,
    '--site-section-gap': SPACING[t.spacing],
  } as CSSProperties;
}

/** 制作スタジオのキャンバスだけに付ける目印（公開版・公開前プレビューには出さない） */
function ed(ctx: RenderContext, path: string): Record<string, string> {
  return ctx.editing ? { 'data-vx-path': path } : {};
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
}: {
  src: string | null;
  srcSet?: string | null;
  sizes: string;
  /** 最初の画面に入る写真（遅延読み込みにせず、先に読む） */
  priority?: boolean;
  alt: string;
  illustrative?: boolean;
  illustrativeText?: string;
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
      />
      {illustrative && <figcaption className="site-illustrative">{illustrativeText}</figcaption>}
    </figure>
  );
}

function SectionBody({
  section,
  ctx,
  first,
}: {
  section: Section;
  ctx: RenderContext;
  /** ページの最初のセクション（写真を先に読む） */
  first?: boolean;
}): ReactNode {
  switch (section.type) {
    case 'hero': {
      const p = section.props;
      return (
        <div className="site-hero">
          <div className="site-hero__text">
            {p.eyebrow && (
              <p className="site-eyebrow" {...ed(ctx, 'props.eyebrow')}>
                {p.eyebrow}
              </p>
            )}
            <h1 className="site-hero__heading" {...ed(ctx, 'props.heading')}>
              {p.heading}
            </h1>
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
            />
          )}
        </div>
      );
    }
    case 'text':
      return (
        <div className="site-prose">
          {section.props.heading && <h2 {...ed(ctx, 'props.heading')}>{section.props.heading}</h2>}
          <Multi ctx={ctx} path="props.body" text={section.props.body} />
        </div>
      );
    case 'features':
      return (
        <>
          {section.props.heading && <h2 {...ed(ctx, 'props.heading')}>{section.props.heading}</h2>}
          <ul className="site-grid">
            {section.props.items.map((it) => (
              <li key={it.id} id={it.id} className="site-card">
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
          {section.props.heading && <h2 {...ed(ctx, 'props.heading')}>{section.props.heading}</h2>}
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
          {section.props.heading && <h2 {...ed(ctx, 'props.heading')}>{section.props.heading}</h2>}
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
                />
                {(img.caption || ctx.isIllustrative?.(img.asset)) && (
                  <figcaption>
                    {img.caption}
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
          {section.props.heading && <h2 {...ed(ctx, 'props.heading')}>{section.props.heading}</h2>}
          <ul className="site-grid">
            {section.props.items.map((it) => (
              <li key={it.id} id={it.id} className="site-card">
                {it.image && (
                  <Figure
                    src={ctx.assetUrl(it.image)}
                    srcSet={ctx.assetSrcSet?.(it.image)}
                    sizes={IMAGE_SIZES.third}
                    alt=""
                    illustrative={ctx.isIllustrative?.(it.image)}
                    illustrativeText={str(ctx).illustrative}
                  />
                )}
                <h3 {...(it.pageId ? {} : ed(ctx, `props.items[${it.id}].title`))}>
                  {it.pageId ? <a href={ctx.pageHref(it.pageId)}>{it.title}</a> : it.title}
                </h3>
                <Multi ctx={ctx} path={`props.items[${it.id}].summary`} text={it.summary} />
              </li>
            ))}
          </ul>
        </>
      );
    case 'cta':
      return (
        <div className="site-cta">
          <h2 {...ed(ctx, 'props.heading')}>{section.props.heading}</h2>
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
          <h2 {...ed(ctx, 'props.heading')}>{p.heading}</h2>
          {p.body && <Multi ctx={ctx} path="props.body" text={p.body} />}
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
        <div className="site-ext" data-mx-ext={section.id}>
          {ctx.mode === 'preview' && (
            <p className="site-note">{str(ctx).extensionPreview(p.name)}</p>
          )}
          <div className="site-ext-fallback" data-mx-fallback={section.id}>
            {p.fallback.heading && <h2>{p.fallback.heading}</h2>}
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
          {section.props.heading && <h2 {...ed(ctx, 'props.heading')}>{section.props.heading}</h2>}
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

/** 端末別の並び順・非表示をクラスと CSS 変数で表す（同じ HTML をコンテナ幅で切り替える） */
function layoutAttrs(section: Section): { className: string; style?: CSSProperties } {
  const classes = ['site-section', `site-section--${section.type}`];
  if (section.layout?.mobile?.hidden) classes.push('site-hide-mobile');
  if (section.layout?.desktop?.hidden) classes.push('site-hide-desktop');
  const order = section.layout?.mobile?.order;
  return {
    className: classes.join(' '),
    style: order !== undefined ? ({ '--site-mobile-order': order } as CSSProperties) : undefined,
  };
}

export interface SitePageProps {
  ctx: RenderContext;
}

/** 3D演出の枠へ渡す値（クライアント部品へ渡せるよう、関数ではなく解決済みの値にする） */
function sceneProps(scene: Scene, ctx: RenderContext, split: boolean) {
  const t = ctx.doc.theme.colors;
  const hotspotHrefs: Record<string, string> = {};
  for (const h of scene.hotspots ?? [])
    if (h.target) hotspotHrefs[h.id] = actionHref(h.target, ctx);
  return {
    scene,
    modelUrl: scene.model ? ctx.assetUrl(scene.model.asset) : null,
    posterUrl: scene.fallbackImage ? ctx.assetUrl(scene.fallbackImage) : null,
    posterSrcSet: scene.fallbackImage ? (ctx.assetSrcSet?.(scene.fallbackImage) ?? null) : null,
    posterSizes: split ? IMAGE_SIZES.half : IMAGE_SIZES.full,
    illustrative: !scene.model || (ctx.isIllustrative?.(scene.model.asset) ?? false),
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
      data-scene-preset={props.scene.preset}
      data-scene-state="poster"
    >
      <div className="site-scene__viewport">
        <div className="site-scene__stage">
          <figure className="site-scene__poster">
            {props.posterUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={props.posterUrl} alt="" loading="lazy" decoding="async" />
            ) : (
              <div className="site-scene__placeholder" />
            )}
          </figure>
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
function SceneSlot({ scene, ctx, split }: { scene: Scene; ctx: RenderContext; split: boolean }) {
  const props = sceneProps(scene, ctx, split);
  if (ctx.thumbnail) return <ScenePoster {...props} />;
  if (!ctx.islands) return <SceneBlock {...props} />;
  return (
    <>
      <div className="site-island" data-mirai-island="scene">
        <SceneBlock {...props} />
      </div>
      <script
        type="application/json"
        data-mirai-island-props=""
        dangerouslySetInnerHTML={{ __html: scriptJson(props) }}
      />
    </>
  );
}

/** サイトの1ページを描画する。重要な文・リンク・フォームはすべて HTML として出力する。 */
export function SitePage({ ctx }: SitePageProps) {
  const { doc, page } = ctx;
  const scene = page.scene;
  // split：PCでは最初のセクションの横に3D、スマホでは最初のセクションの下に3D
  const split =
    !!scene &&
    scene.display.desktop === 'split' &&
    scene.preset !== 'scroll_explainer' &&
    page.sections.length > 0;
  /**
   * 3D を最初のセクション（見出し・行動ボタン）の後に置く構図。
   * スクロール解説：見出しを読んでから、3D を固定して段階の説明を流す。
   * 空間展示：入口の看板（短い見出しとボタン）の下に展示空間を広く見せる。
   * どちらも最初の画面に見出しと行動ボタンが入るようにする（3D を先頭に置くと画面の下に押し出される）。
   */
  const afterFirst =
    !!scene &&
    !split &&
    (scene.preset === 'scroll_explainer' || scene.preset === 'spatial_exhibit') &&
    page.sections.length > 0;
  return (
    <div
      className="site-root"
      style={themeStyle(ctx)}
      data-page-id={page.id}
      data-scene-layout={scene ? (split ? 'split' : afterFirst ? scene.preset : 'top') : undefined}
      lang={langOf(ctx)}
    >
      <a className="site-skip" href="#site-main">
        {str(ctx).skip}
      </a>
      <header className="site-header">
        <a
          className="site-brand"
          href={ctx.pageHref(doc.pages.find((p) => p.slug === '')?.id ?? page.id)}
        >
          {doc.theme.logo && ctx.assetUrl(doc.theme.logo) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={ctx.assetUrl(doc.theme.logo)!}
              srcSet={ctx.assetSrcSet?.(doc.theme.logo) ?? undefined}
              sizes={ctx.assetSrcSet?.(doc.theme.logo) ? IMAGE_SIZES.logo : undefined}
              alt={doc.meta.name}
              height={32}
            />
          ) : (
            doc.meta.name
          )}
        </a>
        {doc.navigation.items.length > 0 && (
          <nav aria-label={str(ctx).siteNav}>
            <ul className="site-nav">
              {doc.navigation.items.map((n) => (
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
        )}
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
      </header>
      <main id="site-main" className="site-main">
        {scene && !split && !afterFirst && <SceneSlot scene={scene} ctx={ctx} split={false} />}
        <div className="site-sections">
          {page.sections.map((section, i) => {
            const attrs = layoutAttrs(section);
            const body = (
              <section
                key={section.id}
                id={section.id}
                {...attrs}
                {...(ctx.editing ? { 'data-vx-section': section.type } : {})}
              >
                <div className="site-container">
                  <SectionBody section={section} ctx={ctx} first={i === 0} />
                </div>
              </section>
            );
            if (afterFirst && i === 0 && scene)
              return (
                <Fragment key={section.id}>
                  {body}
                  <div className="site-scene-after" style={attrs.style}>
                    <SceneSlot scene={scene} ctx={ctx} split={false} />
                  </div>
                </Fragment>
              );
            if (split && i === 0 && scene)
              return (
                <div key="split" className="site-split" style={attrs.style}>
                  {body}
                  <SceneSlot scene={scene} ctx={ctx} split />
                </div>
              );
            return body;
          })}
        </div>
      </main>
      <footer className="site-footer">
        <div className="site-container">
          <p>{str(ctx).copyright(doc.meta.name)}</p>
        </div>
      </footer>
    </div>
  );
}
