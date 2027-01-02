'use client';

import { useId, type ReactNode } from 'react';
import { BRIEF_MAX } from '@/lib/brief';
import { useEarlyText } from './useEarlyText';
import './brief.css';

export interface BriefWords {
  label: string;
  placeholder: string;
  send: string;
}

/** The field where somebody says what site they want. The same one on the front page and in the product. */
export function BriefField({
  words,
  text,
  onText,
  onSend,
  busy = false,
  note,
}: {
  words: BriefWords;
  text: string;
  onText: (text: string) => void;
  onSend: () => void;
  busy?: boolean;
  /** What stands beside the button. */
  note?: ReactNode;
}) {
  const id = useId();
  const early = useEarlyText(onText);
  return (
    <form
      method="post"
      className="vx-brief"
      aria-busy={busy || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && !busy) onSend();
      }}
    >
      <label className="vx-visually-hidden" htmlFor={id}>
        {words.label}
      </label>
      <textarea
        ref={early}
        id={id}
        name="brief"
        rows={2}
        maxLength={BRIEF_MAX}
        value={text}
        readOnly={busy}
        placeholder={words.placeholder}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e) => {
          // Enter also takes over a word from a Japanese or Korean keyboard. That one does not send
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <div className="vx-brief__foot">
        <span>{note}</span>
        <button disabled={busy || !text.trim()}>{words.send}</button>
      </div>
    </form>
  );
}
