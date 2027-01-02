'use client';

import { useState, type ComponentProps } from 'react';

/** A picture of the library. Squares show through where it is transparent, but only once it is there */
export function Picture({ type, ...props }: ComponentProps<'img'> & { type: string }) {
  const [ready, setReady] = useState(false);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...props}
      alt=""
      // One that came before React did tells nobody any more
      ref={(img) => {
        if (img?.complete) setReady(true);
      }}
      onLoad={() => setReady(true)}
      data-clear={(ready && type !== 'image/jpeg') || undefined}
    />
  );
}
