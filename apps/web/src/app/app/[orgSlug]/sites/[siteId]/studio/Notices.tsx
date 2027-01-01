'use client';

import { useEffect, type ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { useDoc, useStudio, type Notice } from './context';
import { heldBack } from './held';
import { NATIVE } from './TopBar';

/** What just happened, where the canvas does not show it. */
export function Notices() {
  const { notices } = useStudio();
  const { state } = useDoc();
  const shown = notices.filter((n) => !n.until || n.until === state.settled);
  return (
    <div className="vx-toasts" aria-live="polite">
      {shown.map((n) => (
        <Toast key={n.id} notice={n} />
      ))}
    </div>
  );
}

/** One with an action, or about a mistake, needs time to be read and used. */
const SHORT = 5000;
const LONG = 9000;

function Toast({ notice: n }: { notice: Notice }) {
  const t = useT();
  const { dismiss } = useStudio();
  const time = n.action || n.tone === 'error' ? LONG : SHORT;
  useEffect(() => {
    const timer = setTimeout(() => dismiss(n.id), time);
    return () => clearTimeout(timer);
  }, [dismiss, n.id, time]);
  return (
    <div
      className="vx-toast"
      data-tone={n.tone}
      data-testid="studio-notice"
      role={n.tone === 'error' ? 'alert' : 'status'}
    >
      <div className="vx-toast__text">
        <p data-user-content="">{n.text}</p>
        {n.changes && n.changes.length > 0 && (
          <ul className="vx-toast__changes" data-user-content="">
            {n.changes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        )}
      </div>
      {n.action && (
        <button
          type="button"
          className="vx-textbtn"
          onClick={() => {
            dismiss(n.id);
            n.action!.run();
          }}
        >
          {n.action.label}
        </button>
      )}
      <button
        type="button"
        className="vx-iconbtn vx-iconbtn--s"
        aria-label={t('common.close')}
        onClick={() => dismiss(n.id)}
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

function Band({
  tone = 'plain',
  alert,
  testId,
  text,
  children,
}: {
  tone?: 'plain' | 'warn' | 'error' | 'select';
  alert?: boolean;
  testId?: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div
      className="vx-band"
      data-tone={tone}
      data-testid={testId}
      role={alert ? 'alert' : 'status'}
    >
      <p>{text}</p>
      {children && <div className="vx-band__actions">{children}</div>}
    </div>
  );
}

/**
 * What stays true until something is done about it, above the canvas. Only the most pressing one
 * is shown: two bands would push the page away from what one was doing.
 */
export function Bands() {
  const t = useT();
  const s = useStudio();
  const { state } = useDoc();
  const { store } = s;
  if (state.conflict) {
    const { overlapping } = state.conflict;
    const same = overlapping?.length;
    return (
      <Band
        alert
        tone="warn"
        testId="conflict-band"
        text={
          same
            ? t('canvas.band.conflict', { count: same })
            : t(overlapping ? 'canvas.band.conflictElsewhere' : 'canvas.band.conflictUnknown')
        }
      >
        <button type="button" className="vx-btn" onClick={() => void store.reload()}>
          {t('canvas.band.discardMine')}
        </button>
        <button type="button" className="vx-btn vx-btn--main" onClick={() => void store.merge()}>
          {t(same ? 'canvas.band.overwrite' : 'canvas.band.keepBoth')}
        </button>
      </Band>
    );
  }
  if (state.save === 'signedOut')
    return (
      <Band
        alert
        tone="error"
        testId="signed-out-band"
        text={t('canvas.band.signedOut', { count: store.waiting })}
      >
        <a className="vx-btn" href="/login" target="_blank" rel="noopener">
          {t('canvas.band.signIn')}
        </a>
        <button type="button" className="vx-btn vx-btn--main" onClick={() => store.retry()}>
          {t('canvas.band.resume')}
        </button>
      </Band>
    );
  if (state.save === 'offline')
    return (
      <Band
        alert
        tone="warn"
        testId="offline-band"
        text={t('canvas.band.offline', { count: store.waiting })}
      >
        <button type="button" className="vx-btn" onClick={() => store.retry()}>
          {t('canvas.band.retry')}
        </button>
      </Band>
    );
  if (s.playing)
    return (
      <Band testId="play-band" text={t('canvas.view.playing')}>
        <button
          type="button"
          className="vx-btn"
          aria-keyshortcuts="Escape"
          onClick={() => s.setPlaying(false)}
        >
          {t('canvas.view.stop')}
          <kbd aria-hidden="true">Esc</kbd>
        </button>
      </Band>
    );
  if (s.growing) return <Band tone="select" testId="growing-band" text={t('panels.ai.growing')} />;
  if (s.suggestion)
    return (
      <Band tone="select" testId="proposal-banner" text={t('canvas.view.suggestion')}>
        <button type="button" className="vx-btn" onClick={() => s.setSuggestion(null)}>
          {t('canvas.view.suggestionBack')}
        </button>
      </Band>
    );
  // A text says itself what is wrong with it while its field is on the screen
  const [lost, ...more] = heldBack(store).filter(
    (x) => s.panel !== 'languages' || x.lang !== s.lang,
  );
  if (lost)
    return (
      <Band
        alert
        tone="warn"
        testId="held-band"
        text={t('canvas.band.tooLong', { count: 1 + more.length })}
      >
        <button
          type="button"
          className="vx-btn"
          onClick={() => {
            s.setLang(lost.lang);
            s.openPanel('languages');
          }}
        >
          {t('canvas.band.openTranslation')}
        </button>
      </Band>
    );
  if (!s.canEdit) return <Band testId="read-only" text={t('canvas.view.readOnly')} />;
  if (s.translating)
    return (
      <Band
        testId="translation-banner"
        text={t('canvas.view.translation', { lang: NATIVE[s.lang] })}
      />
    );
  return null;
}
