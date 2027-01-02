import type { ReactNode } from 'react';
import '@/site-renderer/site.css';
import './draft.css';

/** A page of a site that is not public, below a bar that says so */
export function Draft({ bar, children }: { bar: ReactNode; children: ReactNode }) {
  return (
    <div className="draft">
      <div className="draft-bar" role="note">
        {bar}
      </div>
      {children}
    </div>
  );
}
