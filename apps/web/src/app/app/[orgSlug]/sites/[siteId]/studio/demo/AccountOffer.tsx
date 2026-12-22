'use client';

import { useEffect, useId, useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { NeedsAccount, type AccountNeed } from '../backend';
import { useStudio } from '../context';
import './demo.css';

/** Says why something needs an account, whenever somebody uses it without one. */
export function AccountOffer() {
  const t = useT();
  const { offers } = useStudio();
  const [need, setNeed] = useState<AccountNeed | null>(null);
  const why = useId();
  useEffect(() => {
    offers.current = (e) => {
      if (!(e instanceof NeedsAccount)) return false;
      setNeed(e.need);
      return true;
    };
    return () => {
      offers.current = null;
    };
  }, [offers]);
  if (!need) return null;
  const close = () => setNeed(null);
  return (
    <Dialog
      title={t(`demo.account.${need}.title`)}
      describedBy={why}
      onClose={close}
      className="vx-account"
      titleClassName="vx-account__title"
    >
      <p id={why}>
        {t(`demo.account.${need}.why`)} {t('demo.account.goesAlong')}
      </p>
      <div className="vx-account__actions">
        <a className="vx-btn" href="/login">
          {t('demo.account.logIn')}
        </a>
        <a className="vx-btn vx-btn--main" href="/signup">
          {t('demo.account.signUp')}
        </a>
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
