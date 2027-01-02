'use client';

import { useEffect, useState } from 'react';
import { BriefField, type BriefWords } from '@/components/BriefField';
import { keepBrief, MAKE_SITE, readBrief } from '@/lib/brief';
import { withNext } from '@/lib/safe-next';

export interface HomeBriefProps {
  words: Omit<BriefWords, 'label'> & { ask: string };
  /** Where the request goes: to the product, or to the sign-up first. */
  next: string;
  editor: { href: string; label: string };
}

/**
 * Where a site is asked for on the front page. What was written waits in the browser until there is an account, and the
 * site begins from it right after (app/new/BriefStart.tsx).
 */
export function HomeBrief({ words, next, editor }: HomeBriefProps) {
  const [text, setText] = useState('');
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const kept = readBrief();
    if (kept) setText((now) => now || kept.text);
    // Back from the sign-up the browser shows this page as it was left
    const back = () => setLeaving(false);
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);
  return (
    <div className="home-brief">
      <BriefField
        words={{ ...words, label: words.ask }}
        text={text}
        onText={setText}
        busy={leaving}
        onSend={() => {
          setLeaving(true);
          keepBrief(text);
          window.location.assign(next === MAKE_SITE ? next : withNext(next, MAKE_SITE));
        }}
        note={
          <a className="mk-link" href={editor.href}>
            {editor.label}
          </a>
        }
      />
    </div>
  );
}
