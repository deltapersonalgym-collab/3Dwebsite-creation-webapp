import { Fragment, type ReactNode } from 'react';

/** Puts elements such as links where a text says `{name}`, since each language has them in another place. */
export const withParts = (text: string, parts: Record<string, ReactNode>): ReactNode[] =>
  text
    .split(/\{(\w+)\}/)
    .map((piece, i) => <Fragment key={i}>{i % 2 ? parts[piece] : piece}</Fragment>);
