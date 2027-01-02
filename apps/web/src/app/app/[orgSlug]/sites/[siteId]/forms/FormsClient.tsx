'use client';

import { useCallback, useRef } from 'react';
import { useConfirm } from '@/components/Dialog';
import { useAction } from '@/components/useAction';
import { useData, Waiting } from '@/components/useData';
import { useFormat, useIntlLocale, useT } from '@/i18n/client';
import type { MessageKey, Translate } from '@/i18n/t';
import { apiFetch } from '@/lib/api-client';
import { FormSettings } from './FormSettings';
import type { Settings } from './types';

type Channel = 'notify_email' | 'webhook' | 'document_email';
type DeliveryStatus = 'pending' | 'sent' | 'retrying' | 'failed' | 'paused' | 'skipped';
interface Delivery {
  id: string;
  channel: Channel;
  target: string;
  status: DeliveryStatus;
  attempts: number;
  lastError: { code: string; message: string; httpStatus?: number; detail?: string } | null;
  sentAt: string | null;
  mail: {
    status: 'pending' | 'sent' | 'failed';
    simulated: boolean;
    problem: 'refused' | 'unsent' | null;
  } | null;
  canRetry: boolean;
}
interface Submission {
  id: string;
  formHeading: string;
  pagePath: string;
  lang: string | null;
  fields: { name: string; label: string; value: string }[];
  duplicateCount: number;
  createdAt: string;
  deliveries: Delivery[];
}
interface Submissions {
  submissions: Submission[];
  nextBefore: string | null;
}

const CHANNEL: Record<Channel, MessageKey> = {
  notify_email: 'content.forms.channel.notify_email',
  webhook: 'content.forms.channel.webhook',
  document_email: 'content.forms.channel.document_email',
};
const STATUS: Record<DeliveryStatus, { label: MessageKey; cls: string }> = {
  pending: { label: 'content.forms.delivery.pending', cls: '' },
  sent: { label: 'content.forms.delivery.sent', cls: 'adm-badge--ok' },
  retrying: { label: 'content.forms.delivery.retrying', cls: 'adm-badge--warn' },
  failed: { label: 'content.forms.delivery.failed', cls: 'adm-badge--danger' },
  paused: { label: 'content.forms.delivery.paused', cls: 'adm-badge--warn' },
  skipped: { label: 'content.forms.delivery.skipped', cls: '' },
};

/** Why something was not sent (`last_error.code`) */
const REASON: Record<string, MessageKey> = {
  address_waiting: 'content.forms.reason.address_waiting',
  address_declined: 'content.forms.reason.address_declined',
  address_late: 'content.forms.reason.address_late',
  address_removed: 'content.forms.reason.address_removed',
  document_not_set: 'content.forms.reason.document_not_set',
  document_missing: 'content.forms.reason.document_missing',
  origin_missing: 'content.forms.reason.origin_missing',
  webhook_not_set: 'content.forms.reason.webhook_not_set',
  webhook_url_invalid: 'content.forms.reason.webhook_url_invalid',
  webhook_private: 'content.forms.reason.webhook_private',
  webhook_timeout: 'content.forms.reason.webhook_timeout',
  webhook_network: 'content.forms.reason.webhook_network',
};

/** The same order in every row: the own team, the own systems, the visitor */
const CHANNELS: Channel[] = ['notify_email', 'webhook', 'document_email'];

/**
 * One entry for the addresses that share a state, so that a message to a whole team stays short. What can be sent
 * again has an entry of its own, with its button.
 */
function entries(deliveries: Delivery[]): Delivery[][] {
  const found = new Map<string, Delivery[]>();
  const inOrder = [...deliveries].sort(
    (a, b) =>
      CHANNELS.indexOf(a.channel) - CHANNELS.indexOf(b.channel) || (a.target < b.target ? -1 : 1),
  );
  for (const d of inOrder) {
    const state = [
      d.channel,
      deliveryState(d).label,
      d.attempts > 1 && d.attempts,
      d.lastError?.code,
    ];
    const key = d.canRetry ? d.id : state.join();
    found.set(key, [...(found.get(key) ?? []), d]);
  }
  return [...found.values()];
}

/** For mail, what became of it after it was handed over counts too. A simulated one says that it did not arrive */
function deliveryState(d: Delivery): { label: MessageKey; cls: string } {
  if (d.status === 'sent' && d.mail) {
    if (d.mail.status === 'sent' && d.mail.simulated)
      return { label: 'content.forms.delivery.mailSimulated', cls: 'adm-badge--warn' };
    if (d.mail.status !== 'sent')
      return d.mail.problem
        ? { label: 'content.forms.delivery.mailFailed', cls: 'adm-badge--danger' }
        : { label: 'content.forms.delivery.mailPending', cls: '' };
  }
  // The CRM is paused by the team. A mail waits for the owner of the address
  if (d.status === 'paused' && d.channel === 'notify_email')
    return { label: 'content.forms.delivery.waiting', cls: 'adm-badge--warn' };
  return STATUS[d.status];
}

/** What to know, or to do, about a delivery that has not arrived */
function deliveryReason(t: Translate, d: Delivery): string | null {
  if (d.status === 'sent')
    return d.mail?.problem === 'refused'
      ? t('content.forms.reason.mail_refused')
      : d.mail?.problem === 'unsent'
        ? t('content.forms.reason.mail_unsent')
        : null;
  const e = d.lastError;
  if (!e) return null;
  if (e.code === 'webhook_http')
    return t('content.forms.reason.webhook_http', { status: String(e.httpStatus ?? '') });
  return Object.hasOwn(REASON, e.code) ? t(REASON[e.code]!) : e.message;
}

export function FormsClient({
  orgId,
  orgSlug,
  siteId,
  canManage,
  archived,
  me,
}: {
  orgId: string;
  orgSlug: string;
  siteId: string;
  canManage: boolean;
  /** What has come in stays, but nothing comes in or goes out anymore, so there is nothing to set */
  archived: boolean;
  /** The own address, if it is confirmed */
  me: string | null;
}) {
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const settings = useData<{ settings: Settings }>(`${base}/forms`);

  const page = useCallback(
    (before?: string | null) =>
      apiFetch<Submissions>(
        `${base}/form-submissions${before ? `?before=${encodeURIComponent(before)}` : ''}`,
      ),
    [base],
  );
  // Reading again brings back as many as were open, so that the place in a long list is kept
  const open = useRef(0);
  const received = useData<Submissions>(
    useCallback(async () => {
      let next = await page();
      const all = [...next.submissions];
      while (next.nextBefore && all.length < open.current) {
        next = await page(next.nextBefore);
        all.push(...next.submissions);
      }
      open.current = all.length;
      return { submissions: all, nextBefore: next.nextBefore };
    }, [page]),
  );

  if (!settings.data || !received.data) return <Waiting on={[settings, received]} rows={5} tall />;
  const { submissions, nextBefore } = received.data;
  return (
    <>
      <Received
        base={base}
        submissions={submissions}
        siteLang={settings.data.settings.lang}
        canManage={canManage}
        canRetry={canManage && !archived}
        reload={received.reload}
        more={
          nextBefore
            ? async () => {
                const next = await page(nextBefore);
                open.current = submissions.length + next.submissions.length;
                received.set({
                  submissions: [...submissions, ...next.submissions],
                  nextBefore: next.nextBefore,
                });
              }
            : null
        }
      />
      {!archived && (
        <FormSettings
          base={base}
          orgId={orgId}
          orgSlug={orgSlug}
          settings={settings.data.settings}
          me={me}
          canManage={canManage}
          onChange={(s) => settings.set({ settings: s })}
          reload={() => Promise.all([settings.reload(), received.reload()])}
        />
      )}
    </>
  );
}

function Received({
  base,
  submissions,
  siteLang,
  canManage,
  canRetry,
  reload,
  more,
}: {
  base: string;
  submissions: Submission[];
  /** Default language of the site. Messages from pages in another one say so */
  siteLang: string;
  canManage: boolean;
  canRetry: boolean;
  reload: () => Promise<void>;
  /** Shows older ones too */
  more: (() => Promise<void>) | null;
}) {
  const t = useT();
  const fmt = useFormat();
  const intl = useIntlLocale();
  const list = useAction({ reload, floating: true });
  const older = useAction({ reload: async () => undefined, floating: true });
  const { ask, element } = useConfirm();
  const busy = list.pending || older.pending;

  const retry = (d: Delivery) =>
    list.run(async () => {
      await apiFetch(`${base}/form-deliveries/${d.id}/retry`, { method: 'POST' });
    });
  const remove = (s: Submission) =>
    ask({
      title: t('content.forms.notice.removeTitle'),
      text: t('content.forms.notice.removeText'),
      action: t('common.delete'),
      danger: true,
      run: async () => {
        await apiFetch(`${base}/form-submissions/${s.id}`, { method: 'DELETE' });
        await reload();
      },
    });

  return (
    <section className="adm-part" aria-labelledby="received">
      <div className="adm-part__head">
        <h2 id="received" className="adm-h2">
          {t('content.forms.list.heading')}
        </h2>
        <button
          type="button"
          className="adm-btn adm-btn--small"
          disabled={busy}
          onClick={() => list.run(async () => null)}
        >
          {t('content.forms.list.refresh')}
        </button>
      </div>
      {list.message}
      {older.message}
      {submissions.length === 0 ? (
        <p className="adm-muted" data-testid="submissions-empty">
          {t('content.forms.list.empty')}
        </p>
      ) : (
        <table className="adm-table received">
          <thead>
            <tr>
              <th scope="col">{t('content.forms.list.colReceived')}</th>
              <th scope="col">{t('content.forms.list.colContent')}</th>
              <th scope="col">{t('content.forms.list.colDelivery')}</th>
              {canManage && (
                <th scope="col">
                  <span className="vx-visually-hidden">{t('content.forms.list.colActions')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {submissions.map((s) => (
              <tr key={s.id} data-testid="submission">
                <td>
                  {fmt.dateTime(s.createdAt)}
                  <span className="adm-sub">{s.formHeading}</span>
                  <span className="adm-sub">{s.pagePath}</span>
                  {s.lang && s.lang !== siteLang && (
                    <span className="adm-sub">
                      {t('content.forms.list.language', {
                        language: new Intl.DisplayNames(intl, { type: 'language' }).of(s.lang)!,
                      })}
                    </span>
                  )}
                  <span className="adm-sub">
                    {t('content.forms.list.number', { id: s.id.slice(0, 8) })}
                  </span>
                  {s.duplicateCount > 0 && (
                    <span className="adm-sub">
                      {t('content.forms.list.duplicate', { count: s.duplicateCount })}
                    </span>
                  )}
                </td>
                <td>
                  <dl className="received__fields">
                    {s.fields.map((f) => (
                      <div key={f.name}>
                        <dt>{f.label}</dt>
                        <dd>
                          {f.value || (
                            <span className="adm-muted">{t('content.forms.list.notEntered')}</span>
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </td>
                <td>
                  {s.deliveries.length === 0 ? (
                    <span className="adm-muted">{t('content.forms.list.noDeliveries')}</span>
                  ) : (
                    <ul className="received__deliveries">
                      {entries(s.deliveries).map((same) => {
                        const d = same[0]!;
                        return (
                          <DeliveryItem
                            key={d.id}
                            delivery={d}
                            targets={same.map((x) => x.target)}
                            onRetry={canRetry && d.canRetry ? () => retry(d) : null}
                            busy={busy}
                          />
                        );
                      })}
                    </ul>
                  )}
                </td>
                {canManage && (
                  <td className="adm-table__actions">
                    <button
                      type="button"
                      className="adm-btn adm-btn--small adm-btn--ghost adm-btn--danger"
                      disabled={busy}
                      onClick={() => void remove(s)}
                    >
                      {t('common.delete')}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {more && (
        <button
          type="button"
          className="adm-btn received__more"
          disabled={busy}
          onClick={() => older.run(more)}
        >
          {t('content.forms.list.more')}
        </button>
      )}
      {element}
    </section>
  );
}

/** Where a message went, and whether it arrived */
function DeliveryItem({
  delivery: d,
  targets,
  onRetry,
  busy,
}: {
  delivery: Delivery;
  /** All that share what is said about `delivery` */
  targets: string[];
  onRetry: (() => void) | null;
  busy: boolean;
}) {
  const t = useT();
  const state = deliveryState(d);
  const reason = deliveryReason(t, d);
  // What the other system said helps those who look after it
  const answer = d.status !== 'sent' && d.lastError?.detail;
  return (
    <li data-testid="delivery" data-channel={d.channel} data-status={d.status}>
      <div>
        <span className="received__channel">{t(CHANNEL[d.channel])}</span>
        <span className={`adm-badge ${state.cls}`.trim()}>{t(state.label)}</span>
        {d.attempts > 1 && (
          <span className="adm-muted">
            {t('content.forms.list.attempts', { count: d.attempts })}
          </span>
        )}
      </div>
      {targets.map((target) => (
        <span key={target} className="adm-sub">
          {target}
        </span>
      ))}
      {reason && <span className="adm-sub">{reason}</span>}
      {answer && (
        <span className="adm-sub">
          <code>{answer}</code>
        </span>
      )}
      {onRetry && (
        <button type="button" className="adm-btn adm-btn--small" disabled={busy} onClick={onRetry}>
          {t('content.forms.list.retry')}
        </button>
      )}
    </li>
  );
}
