import type { ReactNode } from 'react';
import { Logo } from './Brand';
import { DocumentLink } from './DocumentLink';
import './message-page.css';

/**
 * A page that only says what happened, and offers one way on. It brings its few styles along: a page like this can take
 * the place of every other one, so the browser loads them with every page.
 */
export function MessagePage({
  title,
  text,
  picture = false,
  alert = false,
  children,
}: {
  title: string;
  text: string;
  /** The voxigon solid beside the text, as on the login pages */
  picture?: boolean;
  /** Read out at once: the page appeared in place of what somebody was doing */
  alert?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="msg" data-picture={picture ? '' : undefined}>
      <header className="msg__top">
        <DocumentLink href="/">
          <Logo height={20} />
        </DocumentLink>
      </header>
      <main className="msg__body">
        <div role={alert ? 'alert' : undefined}>
          <h1>{title}</h1>
          <p>{text}</p>
        </div>
        {children}
      </main>
      {picture && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="msg__picture" src="/stills/solid.webp" alt="" width={1600} height={1600} />
      )}
    </div>
  );
}
