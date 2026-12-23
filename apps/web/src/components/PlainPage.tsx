import type { ReactNode } from 'react';
import { Logo } from './Brand';
import { DocumentLink } from './DocumentLink';

/** A page with nothing but a short form, in the frame of the login pages. The styles are those of the workspace (admin.css) */
export function PlainPage({ children }: { children: ReactNode }) {
  return (
    <div className="adm-auth adm-auth--plain">
      <header className="adm-auth__top">
        <DocumentLink href="/">
          <Logo height={20} />
        </DocumentLink>
      </header>
      <main className="adm-auth__body">
        <div className="adm-card adm-stack">{children}</div>
      </main>
    </div>
  );
}
