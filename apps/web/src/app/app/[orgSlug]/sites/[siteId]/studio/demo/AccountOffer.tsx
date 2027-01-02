'use client';

import { useEffect, useId, useState, type MouseEvent } from 'react';
import { Dialog } from '@/components/Dialog';
import { Icon } from '@/components/Icon';
import { useLocale, useT } from '@/i18n/client';
import { keepBrief, MAKE_SITE } from '@/lib/brief';
import { LOG_IN_WITH_WORK, TAKE_WORK } from '@/lib/kept-work';
import { inLanguage } from '@/lib/public-pages';
import { withNext } from '@/lib/safe-next';
import { NeedsAccount, type AccountNeed } from '../backend';
import { useStudio } from '../context';
import type { Keeper } from './keeper';
import './demo.css';

/**
 * Says why something needs an account, whenever somebody uses it without one. The work is stored
 * before the visitor leaves for the sign-up, from where the new account takes it over.
 */
export function AccountOffer({ keeper, signedIn }: { keeper: Keeper; signedIn?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const { offers, store, round } = useStudio();
  const [asked, setAsked] = useState<{ need: AccountNeed; brief?: string; round: number } | null>(
    null,
  );
  const [leaving, setLeaving] = useState(false);
  /** The work cannot come along. */
  const [lost, setLost] = useState(false);
  const why = useId();
  useEffect(() => {
    offers.current = (e) => {
      if (!(e instanceof NeedsAccount)) return false;
      setAsked({ need: e.need, brief: e.brief, round });
      setLost(keeper.get() === 'failed');
      return true;
    };
    return () => {
      offers.current = null;
    };
  }, [offers, keeper, round]);
  if (asked?.round !== round) return null;
  const { need, brief = '' } = asked;
  /** The AI makes a new site. This one is not what they go on with, but it is kept as well. */
  const anew = need === 'draft';
  const close = () => setAsked(null);
  const leave = async (e: MouseEvent<HTMLAnchorElement>) => {
    if (anew) keepBrief(brief);
    // They know that it stays behind
    if (lost) return;
    const { href } = e.currentTarget;
    const elsewhere = e.metaKey || e.ctrlKey || e.shiftKey;
    if (!elsewhere) e.preventDefault();
    if (leaving) return;
    setLeaving(true);
    await store.flush();
    const kept = await keeper.keep();
    setLeaving(false);
    if (!kept) setLost(true);
    else if (!elsewhere) window.location.assign(href);
  };
  return (
    <Dialog
      title={t(`demo.account.${need}.title`)}
      describedBy={why}
      onClose={close}
      className="vx-account"
      titleClassName="vx-account__title"
    >
      <p id={why}>
        {lost || anew
          ? t(`demo.account.${need}.why`)
          : t('demo.account.text', {
              why: t(`demo.account.${need}.why`),
              goesAlong: t('demo.account.goesAlong'),
            })}
      </p>
      {lost && !anew && (
        <p className="vx-account__lost" role="alert">
          {t('demo.account.staysBehind')}
        </p>
      )}
      <div className="vx-account__actions">
        {signedIn ? (
          <a
            className="vx-btn vx-btn--main"
            href={anew ? MAKE_SITE : TAKE_WORK}
            onClick={leave}
            data-autofocus
          >
            {t('demo.account.goOn')}
          </a>
        ) : (
          <>
            <a
              className="vx-btn"
              href={inLanguage(locale, anew ? withNext('/login', MAKE_SITE) : LOG_IN_WITH_WORK)}
              onClick={leave}
            >
              {t('demo.account.logIn')}
            </a>
            <a
              className="vx-btn vx-btn--main"
              href={inLanguage(locale, anew ? withNext('/signup', MAKE_SITE) : '/signup')}
              onClick={leave}
              data-autofocus
            >
              {t('demo.account.signUp')}
            </a>
          </>
        )}
      </div>
      <button
        type="button"
        className="vx-iconbtn vx-account__close"
        aria-label={t('demo.account.close')}
        title={t('demo.account.close')}
        onClick={close}
      >
        <Icon name="close" size={16} />
      </button>
    </Dialog>
  );
}
