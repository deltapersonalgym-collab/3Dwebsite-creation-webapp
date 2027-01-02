'use client';

import type { ReactNode } from 'react';
import { useConfirm, type Question } from '@/components/Dialog';
import { SettingsSection } from '@/components/Settings';
import { useAction } from '@/components/useAction';

export interface Tie {
  id: string;
  name: string;
  /** What else tells it apart from the others */
  about: string[];
  /** Asked before it is cut. The button in the list has the same words as the one in the dialog */
  question: { title: string; text: ReactNode; action: string };
  /** @returns what is said afterwards */
  cut: () => Promise<string>;
}

/**
 * What an archived site is still connected to. Such a site rests, but its ties can be cut: a domain counts in the plan,
 * and an extension goes on reading. Nothing else can be done with them here.
 */
export function Ties({
  title,
  note,
  ties,
  mayCut,
}: {
  title: string;
  note: string;
  ties: Tie[];
  mayCut: boolean;
}) {
  const confirm = useConfirm();
  const { run, pending, message } = useAction();
  const cut = async (tie: Tie) => {
    const question: Question = { ...tie.question, danger: true };
    if (await confirm.ask(question)) run(tie.cut);
  };
  // What was said about the last one stays when the list has gone
  if (ties.length === 0 && !message) return null;
  return (
    <SettingsSection title={title} help={note}>
      {confirm.element}
      {message}
      {ties.length > 0 && (
        <ul className="adm-items" aria-label={title}>
          {ties.map((tie) => (
            <li key={tie.id}>
              <div>
                <strong data-user-content="">{tie.name}</strong>
                <div className="adm-meta">
                  {tie.about.map((text) => (
                    <span key={text}>{text}</span>
                  ))}
                </div>
              </div>
              {mayCut && (
                <div className="adm-actions">
                  <button
                    type="button"
                    className="adm-btn adm-btn--small adm-btn--ghost adm-btn--danger"
                    disabled={pending}
                    onClick={() => void cut(tie)}
                  >
                    {tie.question.action}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
