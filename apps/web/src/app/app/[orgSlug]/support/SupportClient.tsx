'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useLocale, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';
import { RequestIds } from '@/lib/request-ids';
import { Notice } from '@/components/Notice';
import { SamePageLink } from '@/components/SamePageLink';
import { SettingsSection } from '@/components/Settings';
import {
  SUPPORT_STATUS,
  SupportThread,
  supportTime,
  type SupportMessage,
  type SupportStatus,
} from '@/components/SupportThread';
import { useData, Waiting } from '@/components/useData';

export interface TicketSummary {
  id: string;
  category: string;
  categoryLabel: string;
  subject: string;
  status: SupportStatus;
  createdAt: string;
  lastMessageAt: string;
  createdByName: string | null;
}

/** The name of a category comes from the texts, and for one they don't know from the server */
function useCategoryLabel() {
  const t = useT();
  return (key: string, fallback: string) => {
    const k = `org.support.categories.${key}` as MessageKey;
    const text = t(k);
    return text === k ? fallback : text;
  };
}

/** The address says which request is open. The mails about answers link to it */
export function SupportClient({
  orgId,
  orgSlug,
  seesAll,
  categories,
  initial,
}: {
  orgId: string;
  orgSlug: string;
  seesAll: boolean;
  categories: Record<string, string>;
  initial: TicketSummary[];
}) {
  const t = useT();
  const locale = useLocale();
  const categoryLabel = useCategoryLabel();
  const api = `/api/v1/orgs/${orgId}/support/tickets`;
  const here = `/app/${orgSlug}/support`;
  const id = useSearchParams().get('ticket');
  const [tickets, setTickets] = useState(initial);
  const [created, setCreated] = useState<string | null>(null);
  const [form, setForm] = useState({ category: 'technical', subject: '', body: '' });
  const [requestIds] = useState(() => new RequestIds());
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // The list stands behind the request that is open. If it can't be read, that is no failure of what was sent
  const reloadList = () =>
    void apiFetch<{ tickets: TicketSummary[] }>(api).then(
      (r) => setTickets(r.tickets),
      () => undefined,
    );

  if (id)
    return (
      <Ticket
        key={id}
        api={`${api}/${encodeURIComponent(id)}`}
        list={here}
        isNew={id === created}
        onChange={reloadList}
      />
    );

  return (
    <>
      <h1 className="adm-h1">{t('org.support.title')}</h1>
      <SettingsSection title={t('org.support.newHeading')} help={t('org.support.privacy')}>
        <form
          className="adm-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setPending(true);
            setFormError(null);
            try {
              const r = await apiFetch<{ ticket: TicketSummary }>(api, {
                body: { ...form, requestId: requestIds.idFor(form) },
              });
              requestIds.done();
              setForm({ category: form.category, subject: '', body: '' });
              setCreated(r.ticket.id);
              window.history.pushState(null, '', `${here}?ticket=${r.ticket.id}`);
              window.scrollTo(0, 0);
              reloadList();
            } catch (err) {
              setFormError(err instanceof ApiError ? err.message : t('org.support.sendFailed'));
            } finally {
              setPending(false);
            }
          }}
        >
          <label className="adm-field">
            <span>{t('org.support.category')}</span>
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            >
              {Object.entries(categories).map(([k, v]) => (
                <option key={k} value={k}>
                  {categoryLabel(k, v)}
                </option>
              ))}
            </select>
          </label>
          <label className="adm-field">
            <span>{t('org.support.subject')}</span>
            <input
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value })}
              required
              maxLength={120}
            />
          </label>
          <label className="adm-field">
            <span>{t('org.support.body')}</span>
            <textarea
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              required
              maxLength={10000}
              rows={6}
            />
          </label>
          {formError && (
            <div role="alert" className="adm-alert adm-alert--error">
              {formError}
            </div>
          )}
          <button className="adm-btn adm-btn--primary" disabled={pending}>
            {pending ? t('org.support.sending') : t('org.support.send')}
          </button>
        </form>
      </SettingsSection>

      <SettingsSection
        title={seesAll ? t('org.support.orgTickets') : t('org.support.myTickets')}
        list
      >
        {tickets.length === 0 ? (
          <p className="adm-muted">{t('org.support.empty')}</p>
        ) : (
          <table className="adm-table adm-table--stack">
            <thead>
              <tr>
                <th>{t('org.support.subject')}</th>
                <th>{t('org.support.category')}</th>
                {seesAll && <th>{t('org.support.createdBy')}</th>}
                <th>{t('org.support.status')}</th>
                <th>{t('org.support.updated')}</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map((ticket) => (
                <tr key={ticket.id}>
                  <td>
                    <SamePageLink href={`${here}?ticket=${ticket.id}`}>
                      {ticket.subject}
                    </SamePageLink>
                  </td>
                  <td data-label={t('org.support.category')}>
                    {categoryLabel(ticket.category, ticket.categoryLabel)}
                  </td>
                  {seesAll && (
                    <td data-label={t('org.support.createdBy')}>{ticket.createdByName ?? '—'}</td>
                  )}
                  <td data-label={t('org.support.status')}>
                    <span className={`adm-badge ${SUPPORT_STATUS[ticket.status].cls}`}>
                      {t(SUPPORT_STATUS[ticket.status].labelKey)}
                    </span>
                  </td>
                  <td data-label={t('org.support.updated')}>
                    {supportTime(ticket.lastMessageAt, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </SettingsSection>
    </>
  );
}

function Ticket({
  api,
  list,
  isNew,
  onChange,
}: {
  api: string;
  /** The address of the list */
  list: string;
  /** It was sent a moment ago */
  isNew: boolean;
  onChange: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const categoryLabel = useCategoryLabel();
  const thread = useData<{ ticket: TicketSummary; messages: SupportMessage[] }>(api);
  const back = (
    <SamePageLink className="adm-link adm-back" href={list}>
      {t('org.support.back')}
    </SamePageLink>
  );
  if (!thread.data)
    return (
      <>
        {back}
        <h1 className="adm-h1">{t('org.support.title')}</h1>
        <Waiting on={[thread]} tall />
      </>
    );
  const { ticket, messages } = thread.data;
  const send = async (path: string, body: Record<string, string>) => {
    thread.set(await apiFetch(`${api}/${path}`, { body }));
    onChange();
  };
  return (
    <>
      {back}
      {isNew && messages.length === 1 && <Notice kind="ok">{t('org.support.created')}</Notice>}
      <div className="adm-titlerow">
        <h1 className="adm-h1">{ticket.subject}</h1>
        <span className={`adm-badge ${SUPPORT_STATUS[ticket.status].cls}`}>
          {t(SUPPORT_STATUS[ticket.status].labelKey)}
        </span>
      </div>
      <p className="adm-meta">
        <span>{categoryLabel(ticket.category, ticket.categoryLabel)}</span>
        <span>{t('org.support.received', { date: supportTime(ticket.createdAt, locale) })}</span>
      </p>
      <SupportThread
        messages={messages}
        status={ticket.status}
        replyLabel={
          ticket.status === 'closed' ? t('org.support.replyReopen') : t('org.support.reply')
        }
        closedNote={null}
        onReply={(body, requestId) => send('messages', { body, requestId })}
        onClose={() => send('close', {})}
      />
    </>
  );
}
