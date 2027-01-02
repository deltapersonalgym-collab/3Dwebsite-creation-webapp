import type { CSSProperties } from 'react';
import type { Still, StillKind, Stills, StillSpot } from './stills';

export interface PosterProps {
  /** Picture the customer chose. */
  image: string | null;
  srcSet?: string | null;
  sizes?: string;
  /** Pictures drawn by the engine, for scenes without a chosen one. */
  stills?: Stills | null;
  /** Where the subject goes. */
  at: Record<StillKind, StillSpot>;
  /**
   * Left out, the browser picks between desktop and phone by the width of its window. Set it where
   * the page is drawn at another width than the window has (studio, thumbnails).
   */
  narrow?: boolean;
  /** Windows taller than wide get the picture for phones, whatever their width. */
  upright?: boolean;
  lazy?: boolean;
}

/** What the 3D area shows until the 3D runs, or instead of it. */
export function Poster(props: PosterProps) {
  const { image, srcSet, sizes, stills, at, narrow, upright, lazy } = props;
  const load = lazy
    ? ({ loading: 'lazy', decoding: 'async' } as const)
    : // In the first view, and a candidate for the largest paint
      ({ fetchPriority: 'high' } as const);
  if (image)
    return (
      <figure className="site-scene__poster">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={image}
          srcSet={srcSet ?? undefined}
          sizes={srcSet ? sizes : undefined}
          alt=""
          {...load}
        />
      </figure>
    );
  const wide = stills?.wide ?? stills?.phone;
  const phone = stills?.phone ?? stills?.wide;
  if (!wide || !phone)
    return (
      <figure className="site-scene__poster">
        <div className="site-scene__placeholder" />
      </figure>
    );
  const vars = (name: StillKind, still: Still) => {
    // A phone may have to do with the desktop picture, and the other way round
    const kind = still === stills?.[name] ? name : name === 'wide' ? 'phone' : 'wide';
    const { auto, own } = at[name];
    return {
      [`--${name}-x`]: +(still.width / at[kind].unit).toFixed(3),
      [`--${name}-y`]: +(still.height / at[kind].unit).toFixed(3),
      [`--${name}-rise`]: +at[kind].rise.toFixed(4),
      [`--${name}-dx`]: auto[0] + own[0],
      [`--${name}-dy`]: auto[1] + own[1],
      [`--${name}-own`]: own[1],
      [`--${name}-across`]: at[name].across,
      [`--${name}-share`]: at[name].share,
    };
  };
  return (
    <figure
      className="site-scene__poster"
      data-still=""
      style={{ ...vars('wide', wide), ...vars('phone', phone) } as CSSProperties}
    >
      <picture>
        {narrow === undefined && phone !== wide && (
          // The same as in SceneBlock.tsx: NARROW_MAX and UPRIGHT
          <source
            media={`(max-width: 640px)${upright ? ', (orientation: portrait)' : ''}`}
            srcSet={phone.url}
          />
        )}
        <img src={narrow ? phone.url : wide.url} alt="" {...load} />
      </picture>
    </figure>
  );
}
