'use client';

import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { planLabel, planNeedText } from '@/i18n/plan-text';
import type { MessageKey } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';
import { upgradeNeed, upgradeOffer, type UpgradeNeed } from '@/lib/upgrade';
import type { PlanFeatureDetails } from '@/server/billing/entitlements';
import { isPaidPlanKey, PLANS, type BillingInterval } from '@/server/billing/plans';
import { Dialog } from './Dialog';
import { IntervalSwitch, PlanChange, type BillingOverview } from './PlanChange';
import { PlanContents, PlanPriceText } from './PlanSummary';

function titleKey(need: UpgradeNeed): MessageKey {
  if (need.about !== 'plan') return `upgrade.title.${need.about}`;
  const d = need.details;
  if ('feature' in d) return `upgrade.title.${d.feature}`;
  if (d.limit === 'customDomains' && d.max === 0) return 'upgrade.title.customDomainsNone';
  return `upgrade.title.${d.limit}`;
}

/**
 * Says what the plan limits, which plan lifts it and what that plan costs. An owner goes on to the payment page, or
 * confirms the change of a running subscription right here. Everyone else learns whom to ask.
 */
export function UpgradePrompt({
  orgId,
  need,
  onClose,
  onChanged,
}: {
  orgId: string;
  need: UpgradeNeed;
  onClose: () => void;
  /** The subscription changed while the page stayed open. `text` says what applies from when */
  onChanged: (text: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const fmt = useFormat();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const reasonId = useId();
  const planId = useId();
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<BillingInterval | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/v1/orgs/${orgId}/billing`;

  useEffect(() => {
    let open = true;
    apiFetch<BillingOverview>(base)
      .then((o) => open && setOverview(o))
      .catch(() => open && setFailed(true));
    return () => {
      open = false;
    };
  }, [base]);

  // Back from the payment page with the "back" button: the browser may restore this page as it was left
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => e.persisted && setBusy(false);
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  const offer = overview && upgradeOffer(overview, need);
  const interval =
    offer?.kind === 'plan'
      ? chosen && offer.intervals.includes(chosen)
        ? chosen
        : offer.interval
      : 'month';
  const billingPage = `/app/${orgSlug}/billing`;

  if (confirming && offer?.kind === 'plan') {
    const plan = planLabel(t, offer.plan.key, interval);
    return (
      <Dialog
        key="confirm"
        title={t('org.billing.change.title', { plan })}
        className="adm-card vx-upgrade"
        titleClassName="adm-h2 vx-upgrade__title"
        locked={busy}
        onClose={onClose}
      >
        <PlanChange
          orgId={orgId}
          plan={offer.plan.key}
          interval={interval}
          onDone={(_, change) =>
            onChanged(
              change?.mode === 'period_end'
                ? t('org.billing.change.scheduled', {
                    plan,
                    date: fmt.dateTime(change.effectiveAt, { style: 'long', dateOnly: true }),
                  })
                : t('upgrade.done', { plan: offer.plan.name }),
            )
          }
          onKeep={onClose}
          onBusy={setBusy}
        />
      </Dialog>
    );
  }

  async function checkout(plan: string) {
    setBusy(true);
    setError(null);
    try {
      const { pathname, search, hash } = window.location;
      const r = await apiFetch<{ url: string }>(`${base}/checkout`, {
        body: { plan, interval, returnTo: `${pathname}${search}${hash}` },
      });
      window.location.assign(r.url);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('org.billing.failed'));
      setBusy(false);
    }
  }

  /** The step that solves it. Without one, only the text and a way to close */
  const action = (): ReactNode => {
    const link = (href: string, text: string) => (
      <a className="adm-btn adm-btn--primary vx-upgrade__action" href={href}>
        {text}
      </a>
    );
    if (failed) return link(billingPage, t('nav.billingLink'));
    if (offer?.kind === 'contact') return link('/enterprise', t('org.billing.contact'));
    if (offer?.kind === 'manual')
      return link(`/app/${orgSlug}/support`, t('org.billing.manualNoteLink'));
    if (offer?.kind !== 'plan' || offer.way === 'ask') return null;
    if (offer.way === 'canceling' || offer.way === 'unpaid')
      return link(billingPage, t('nav.billingLink'));
    if (offer.plan.prices?.[interval].state !== 'available') return null;
    return (
      <button
        type="button"
        className="adm-btn adm-btn--primary vx-upgrade__action"
        disabled={busy}
        onClick={() =>
          offer.way === 'change' ? setConfirming(true) : void checkout(offer.plan.key)
        }
      >
        {busy
          ? t('org.billing.preparingCheckout')
          : t(offer.way === 'change' ? 'org.billing.changeTo' : 'org.billing.subscribe', {
              plan: offer.plan.name,
            })}
      </button>
    );
  };

  return (
    <Dialog
      key="offer"
      title={t(titleKey(need))}
      describedBy={reasonId}
      className="adm-card vx-upgrade"
      titleClassName="adm-h2 vx-upgrade__title"
      locked={busy}
      onClose={onClose}
    >
      <div className="adm-stack vx-upgrade__body">
        <p id={reasonId} className="vx-upgrade__reason" style={{ margin: 0 }}>
          {need.about === 'plan'
            ? (need.message ?? planNeedText(t, locale, need.details))
            : need.message}
        </p>
        {error && (
          <div role="alert" className="adm-alert adm-alert--error vx-upgrade__error">
            {error}
          </div>
        )}
        {!offer && (
          <p role="status" className="vx-upgrade__note" style={{ margin: 0 }}>
            {t(failed ? 'upgrade.loadFailed' : 'upgrade.loading')}
          </p>
        )}
        {offer?.kind === 'upgraded' && (
          <p className="vx-upgrade__note" style={{ margin: 0 }}>
            {t('upgrade.upgraded', { plan: PLANS[offer.plan].name })}
          </p>
        )}
        {offer?.kind === 'manual' && (
          <p className="vx-upgrade__note" style={{ margin: 0 }}>
            {t('errors.manual_contract')}
          </p>
        )}
        {offer?.kind === 'contact' && (
          <p className="vx-upgrade__note" style={{ margin: 0 }}>
            {t('upgrade.contact')}
          </p>
        )}
        {offer?.kind === 'plan' && (
          <section className="adm-stack vx-upgrade__plan" aria-labelledby={planId}>
            <h3 id={planId} className="adm-h2 vx-upgrade__name" style={{ margin: 0 }}>
              {offer.plan.name}
            </h3>
            {need.about !== 'plan' && (
              <p className="vx-upgrade__note" style={{ margin: 0 }}>
                {t('upgrade.ai', {
                  plan: offer.plan.name,
                  yen: offer.plan.limits.aiMonthlyBudgetYen,
                })}
              </p>
            )}
            {offer.intervals.length > 1 && (
              <IntervalSwitch
                className="adm-row vx-upgrade__interval"
                value={interval}
                onChange={setChosen}
                disabled={busy}
              />
            )}
            <div role="status" className="vx-upgrade__price">
              <PlanPriceText plan={offer.plan} interval={interval} />
            </div>
            <PlanContents plan={offer.plan} className="billing__limits vx-upgrade__contents" />
            {offer.way === 'ask' && (
              <p className="vx-upgrade__note" style={{ margin: 0 }}>
                {t('upgrade.askOwner', {
                  owners: overview!.owners.join(t('org.billing.listSeparator')),
                })}
              </p>
            )}
            {(offer.way === 'canceling' || offer.way === 'unpaid') && (
              <p className="vx-upgrade__note" style={{ margin: 0 }}>
                {t(`org.billing.changeBlocked.${offer.way}`)}
              </p>
            )}
          </section>
        )}
        <div className="adm-row vx-upgrade__actions">
          {action()}
          <button
            type="button"
            className="adm-btn vx-upgrade__close"
            disabled={busy}
            onClick={onClose}
          >
            {t('common.close')}
          </button>
          {offer?.kind === 'plan' && (
            <a className="vx-upgrade__compare" href={billingPage}>
              {t('upgrade.compare')}
            </a>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * The upgrade prompt for one screen. Put `element` where a note may appear, and give every failed request to `show`:
 *
 * ```tsx
 * const upgrade = useUpgradePrompt(orgId);
 * try { … } catch (e) { if (!upgrade.show(e)) setError(message(e)); }
 * return <>{upgrade.element} … </>;
 * ```
 *
 * `show` returns false if a higher plan would not help: the screen then shows the error as usual. After the payment
 * page the person returns to the same address, and the note tells that they can go on. A screen with a place of its own
 * for such notes takes them with `onChanged`.
 */
export function useUpgradePrompt(
  orgId: string,
  onChanged?: (note: string) => void,
): {
  show: (reason: unknown) => boolean;
  element: ReactNode;
} {
  const t = useT();
  const router = useRouter();
  const [need, setNeed] = useState<UpgradeNeed | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const report = useRef(onChanged);
  useEffect(() => {
    report.current = onChanged;
  });
  const tell = useCallback((text: string) => {
    if (report.current) report.current(text);
    else setNote(text);
  }, []);

  // Back from the payment page (app/[orgSlug]/billing/return). The address alone proves nothing: ask the server
  const asked = useRef(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    const plan = url.searchParams.get('upgraded');
    if (asked.current || !plan) return;
    asked.current = true;
    url.searchParams.delete('upgraded');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    if (!isPaidPlanKey(plan)) return;
    apiFetch<BillingOverview>(`/api/v1/orgs/${orgId}/billing`)
      .then((o) => {
        if (o.account.plan === plan) tell(t('upgrade.done', { plan: PLANS[plan].name }));
      })
      .catch(() => null);
  }, [orgId, t, tell]);

  // Forms disable the button while its request runs, and a disabled button loses the focus. The dialog then finds
  // nothing to give the focus back to when it closes, so keep the last place and return there
  const focused = useRef<HTMLElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const remember = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement) focused.current = e.target;
    };
    document.addEventListener('focusin', remember);
    return () => document.removeEventListener('focusin', remember);
  }, []);
  useEffect(() => {
    if (need) return;
    if (document.activeElement === document.body) opener.current?.focus();
    opener.current = null;
  }, [need]);

  const show = useCallback((reason: unknown) => {
    const n = upgradeNeed(reason);
    if (n) {
      opener.current = focused.current;
      setNote(null);
      setNeed(n);
    }
    return !!n;
  }, []);

  return {
    show,
    element: (
      <>
        {note && (
          <p
            role="status"
            className="adm-alert adm-alert--ok vx-upgrade__done"
            style={{ margin: 0 }}
          >
            {note}
          </p>
        )}
        {need && (
          <UpgradePrompt
            orgId={orgId}
            need={need}
            onClose={() => setNeed(null)}
            onChanged={(text) => {
              setNeed(null);
              tell(text);
              // The parts that the server renders know the new plan after this. The state of the page stays
              router.refresh();
            }}
          />
        )}
      </>
    ),
  };
}

/** A button that opens the prompt for a feature that the page already knows to be missing in the plan */
export function UpgradeButton({
  orgId,
  need,
  children,
}: {
  orgId: string;
  need: PlanFeatureDetails;
  children: ReactNode;
}) {
  const upgrade = useUpgradePrompt(orgId);
  return (
    <>
      {upgrade.element}
      <button type="button" className="adm-btn vx-upgrade__open" onClick={() => upgrade.show(need)}>
        {children}
      </button>
    </>
  );
}
