'use client';

import { Fragment, useState, type ReactNode } from 'react';
import { Dialog, useConfirm } from '@/components/Dialog';
import { AsyncForm, Field } from '@/components/Form';
import { useAction } from '@/components/useAction';
import { useData, Waiting } from '@/components/useData';
import { useT } from '@/i18n/client';
import type { Translate } from '@/i18n/t';
import { apiFetch } from '@/lib/api-client';
import { FactSyncPanel, type Syncs } from './FactSyncPanel';

type Category =
  | 'company'
  | 'contact'
  | 'location'
  | 'audience'
  | 'offering'
  | 'goal'
  | 'proof'
  | 'pricing'
  | 'other';
interface Fact {
  id: string;
  key: string;
  category: Category;
  label: string;
  value: string;
  source: 'user' | 'document' | 'website' | 'ai_suggested';
  sourceDetail: string | null;
  status: 'unverified' | 'verified' | 'rejected';
  version: number;
  usedBy: { pageId: string; pageTitle: string }[];
}

const SOURCE_LABELS = {
  user: 'content.facts.source.user',
  document: 'content.facts.source.document',
  website: 'content.facts.source.website',
  ai_suggested: 'content.facts.source.ai_suggested',
} as const;
const STATUS = {
  unverified: { label: 'content.facts.status.unverified', cls: 'adm-badge--warn' },
  verified: { label: 'content.facts.status.verified', cls: 'adm-badge--ok' },
  rejected: { label: 'content.facts.status.rejected', cls: 'adm-badge--danger' },
} as const;

interface SyncResult {
  status: string;
  auto: boolean;
  publicationNumber: number | null;
  error: { message: string } | null;
}

/** What marking a fact as verified has done to the published pages. The row itself shows the new state */
function syncNotice(t: Translate, label: string, sync: SyncResult | null): ReactNode {
  if (!sync) return null;
  if (sync.error)
    return t('content.facts.notice.verifiedWithError', { label, message: sync.error.message });
  if (sync.status === 'published')
    return t('content.facts.notice.published', {
      label,
      number: String(sync.publicationNumber),
    });
  if (sync.status === 'applied') return t('content.facts.notice.applied', { label });
  return (
    <>
      {t('content.facts.notice.proposed', { label })}{' '}
      <a href="#sync">{t('content.facts.notice.showProposal')}</a>
    </>
  );
}

export interface Allowed {
  canEdit: boolean;
  canVerify: boolean;
  canApprove: boolean;
  canPublish: boolean;
}

export function FactsClient({
  orgId,
  siteId,
  ...rest
}: {
  orgId: string;
  siteId: string;
  /** The product has AI, which can be where a fact comes from */
  ai: boolean;
  categoryLabels: Record<Category, string>;
} & Allowed) {
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const facts = useData<{ facts: Fact[] }>(`${base}/facts`);
  const syncs = useData<Syncs>(`${base}/fact-syncs`);
  if (!facts.data || !syncs.data) return <Waiting on={[facts, syncs]} rows={6} tall />;
  return (
    <Facts
      base={base}
      facts={facts.data.facts}
      syncs={syncs.data}
      reload={() => Promise.all([facts.reload(), syncs.reload()])}
      {...rest}
    />
  );
}

function Facts({
  base,
  facts,
  syncs,
  reload,
  ai,
  categoryLabels,
  canEdit,
  canVerify,
  canApprove,
  canPublish,
}: {
  base: string;
  facts: Fact[];
  syncs: Syncs;
  reload: () => Promise<unknown>;
  ai: boolean;
  categoryLabels: Record<Category, string>;
} & Allowed) {
  const t = useT();
  const [onlyUnverified, setOnlyUnverified] = useState(false);
  const [adding, setAdding] = useState(false);
  const { run, pending, message } = useAction({ reload, floating: true });
  const { ask, element } = useConfirm();
  // A change that waits for approval comes first. The order stays while the page is open, so that nothing jumps
  const [syncFirst] = useState(() => syncs.syncs.some((s) => s.status === 'pending'));

  const unverified = facts.filter((f) => f.status === 'unverified');
  const shown = onlyUnverified ? unverified : facts;
  const add = (kind = '') => (
    <button type="button" className={`adm-btn ${kind}`.trim()} onClick={() => setAdding(true)}>
      {t('content.facts.add.heading')}
    </button>
  );
  const sync = (
    <FactSyncPanel
      key="sync"
      base={`${base}/fact-syncs`}
      data={syncs}
      facts={facts}
      reload={reload}
      canApprove={canApprove}
      canPublish={canPublish}
    />
  );

  return (
    <>
      {syncFirst && sync}
      <section key="facts" className="adm-part" aria-labelledby="facts-heading">
        <div className="adm-part__head">
          <h2 id="facts-heading" className="adm-h2">
            {t('content.facts.list.heading')}
          </h2>
          {facts.length > 0 && (
            <>
              <div
                className="adm-tabs"
                role="group"
                aria-label={t('content.facts.list.filterLabel')}
              >
                <button
                  type="button"
                  aria-pressed={!onlyUnverified}
                  onClick={() => setOnlyUnverified(false)}
                >
                  {t('content.facts.list.all')}
                  <span className="adm-tabs__count">{facts.length}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={onlyUnverified}
                  onClick={() => setOnlyUnverified(true)}
                >
                  {t('content.facts.status.unverified')}
                  <span className="adm-tabs__count">{unverified.length}</span>
                </button>
              </div>
              {canEdit && add()}
            </>
          )}
        </div>
        {message}
        {facts.length === 0 ? (
          <div className="facts__empty">
            <p>{t(canEdit ? 'content.facts.list.none' : 'content.facts.list.noneReadOnly')}</p>
            {canEdit && add('adm-btn--primary')}
          </div>
        ) : shown.length === 0 ? (
          <p className="adm-muted">{t('content.facts.list.empty')}</p>
        ) : (
          <table className="adm-table facts__table" aria-busy={pending}>
            <colgroup>
              <col />
              <col />
              <col />
              <col />
            </colgroup>
            <thead className="vx-visually-hidden">
              <tr>
                <th>{t('content.facts.list.colItem')}</th>
                <th>{t('content.facts.list.colValue')}</th>
                <th>{t('content.facts.list.colStatus')}</th>
                <th>{t('content.facts.list.colActions')}</th>
              </tr>
            </thead>
            {(Object.keys(categoryLabels) as Category[]).map((c) => {
              const rows = shown.filter((f) => f.category === c);
              return (
                rows.length > 0 && (
                  <tbody key={c}>
                    <tr className="facts__group">
                      <th scope="colgroup" colSpan={4}>
                        {categoryLabels[c]}
                      </th>
                    </tr>
                    {rows.map((f) => (
                      <FactRow
                        key={f.id}
                        fact={f}
                        canEdit={canEdit}
                        canVerify={canVerify}
                        busy={pending}
                        onSave={async (value) => {
                          await apiFetch(`${base}/facts/${f.id}`, {
                            method: 'PATCH',
                            body: { value },
                          });
                          await reload();
                        }}
                        onVerify={() =>
                          run(async () => {
                            const r = await apiFetch<{ sync: SyncResult | null }>(
                              `${base}/facts/${f.id}/review`,
                              { body: { status: 'verified' } },
                            );
                            return syncNotice(t, f.label, r.sync);
                          })
                        }
                        onReject={() =>
                          run(async () => {
                            await apiFetch(`${base}/facts/${f.id}/review`, {
                              body: { status: 'rejected' },
                            });
                            return f.usedBy.length > 0
                              ? t('content.facts.notice.rejectedInUse', {
                                  label: f.label,
                                  pages: pagesOf(t, f),
                                })
                              : null;
                          })
                        }
                        onDelete={() =>
                          void ask({
                            title: t('content.facts.list.confirmDelete', { label: f.label }),
                            text:
                              f.usedBy.length > 0
                                ? t('content.facts.list.deleteInUse', { pages: pagesOf(t, f) })
                                : t('content.facts.list.deleteText'),
                            action: t('common.delete'),
                            danger: true,
                            run: async () => {
                              await apiFetch(`${base}/facts/${f.id}`, { method: 'DELETE' });
                              await reload();
                            },
                          })
                        }
                      />
                    ))}
                  </tbody>
                )
              );
            })}
          </table>
        )}
      </section>
      {!syncFirst && (facts.length > 0 || syncs.syncs.length > 0) && sync}
      {adding && (
        <AddFact
          base={`${base}/facts`}
          ai={ai}
          categoryLabels={categoryLabels}
          onClose={() => setAdding(false)}
          onAdded={async () => {
            await reload();
            setOnlyUnverified(false);
            setAdding(false);
          }}
        />
      )}
      {element}
    </>
  );
}

const pagesOf = (t: Translate, f: Fact) =>
  f.usedBy.map((u) => u.pageTitle).join(t('content.shared.listSeparator'));

function FactRow({
  fact: f,
  canEdit,
  canVerify,
  busy,
  onSave,
  onVerify,
  onReject,
  onDelete,
}: {
  fact: Fact;
  canEdit: boolean;
  canVerify: boolean;
  busy: boolean;
  onSave: (value: string) => Promise<void>;
  onVerify: () => void;
  onReject: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  // Null until it was edited once: only then the button takes the focus back
  const [editing, setEditing] = useState<boolean | null>(null);
  const source = t(SOURCE_LABELS[f.source]);
  // To decide on a fact is the first thing to do with a new one. Later it belongs to the editing
  const reject = canVerify &&
    f.status !== 'rejected' &&
    (editing || !canEdit || f.status === 'unverified') && (
      <button
        type="button"
        className="adm-btn adm-btn--small adm-btn--ghost"
        disabled={busy}
        onClick={onReject}
      >
        {t('content.facts.list.reject')}
      </button>
    );
  return (
    <tr data-fact-key={f.key}>
      <td>
        <strong>{f.label}</strong>
        <span className="adm-sub facts__key">
          <code>
            {/* A long key breaks after a dot or an underscore */}
            {f.key.split(/(?<=[._])/).map((part, i) => (
              <Fragment key={i}>
                {part}
                <wbr />
              </Fragment>
            ))}
          </code>
          {f.version > 1 && (
            <span>{t('content.facts.list.version', { version: String(f.version) })}</span>
          )}
        </span>
      </td>
      <td>
        {editing ? (
          <AsyncForm
            submitLabel={t('common.save')}
            secondary
            onCancel={() => setEditing(false)}
            onSubmit={async (form) => {
              await onSave(String(form.get('value')));
              setEditing(false);
            }}
          >
            <div className="adm-field">
              <textarea
                autoFocus
                name="value"
                defaultValue={f.value}
                maxLength={5000}
                aria-label={t('content.facts.list.valueLabel', { label: f.label })}
              />
              {f.status !== 'unverified' && (
                <span className="adm-sub">{t('content.facts.list.editHelp')}</span>
              )}
            </div>
          </AsyncForm>
        ) : (
          <>
            <p className="facts__value">{f.value}</p>
            <div className="adm-meta">
              {(f.source !== 'user' || f.sourceDetail) && (
                <span>
                  {t('content.facts.list.source', {
                    source: f.sourceDetail
                      ? t('content.facts.list.sourceWithDetail', { source, detail: f.sourceDetail })
                      : source,
                  })}
                </span>
              )}
              {f.usedBy.length > 0 && (
                <span>{t('content.facts.list.usedBy', { pages: pagesOf(t, f) })}</span>
              )}
            </div>
          </>
        )}
      </td>
      <td>
        <span className={`adm-badge ${STATUS[f.status].cls}`}>{t(STATUS[f.status].label)}</span>
      </td>
      <td className="adm-table__actions">
        {canVerify && f.status !== 'verified' && !editing && (
          <button
            type="button"
            className={`adm-btn adm-btn--small ${f.status === 'rejected' ? 'adm-btn--ghost' : ''}`.trim()}
            disabled={busy}
            onClick={onVerify}
          >
            {t('content.facts.list.verify')}
          </button>
        )}
        {reject}
        {canEdit &&
          (editing ? (
            <button
              key="delete"
              type="button"
              className="adm-btn adm-btn--small adm-btn--ghost adm-btn--danger"
              disabled={busy}
              onClick={onDelete}
            >
              {t('common.delete')}
            </button>
          ) : (
            <button
              key="edit"
              type="button"
              autoFocus={editing === false}
              className="adm-btn adm-btn--small adm-btn--ghost"
              onClick={() => setEditing(true)}
            >
              {t('common.edit')}
            </button>
          ))}
      </td>
    </tr>
  );
}

function AddFact({
  base,
  ai,
  categoryLabels,
  onClose,
  onAdded,
}: {
  base: string;
  ai: boolean;
  categoryLabels: Record<Category, string>;
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  const t = useT();
  return (
    <Dialog title={t('content.facts.add.heading')} onClose={onClose}>
      <AsyncForm
        submitLabel={t('common.add')}
        onCancel={onClose}
        onSubmit={async (f) => {
          await apiFetch(base, {
            body: {
              category: f.get('category'),
              label: f.get('label'),
              value: f.get('value'),
              source: f.get('source'),
              sourceDetail: f.get('sourceDetail') || undefined,
              key: f.get('key') || undefined,
            },
          });
          await onAdded();
        }}
      >
        <Field label={t('content.facts.add.label')}>
          <input
            name="label"
            required
            maxLength={100}
            placeholder={t('content.facts.add.labelPlaceholder')}
          />
        </Field>
        <Field label={t('content.facts.add.value')}>
          <textarea name="value" required maxLength={5000} />
        </Field>
        <Field label={t('content.facts.add.category')}>
          <select name="category" defaultValue="offering">
            {(Object.keys(categoryLabels) as Category[]).map((c) => (
              <option key={c} value={c}>
                {categoryLabels[c]}
              </option>
            ))}
          </select>
        </Field>
        <div className="facts__source">
          <Field label={t('content.facts.add.source')}>
            <select name="source" defaultValue="user">
              {Object.entries(SOURCE_LABELS)
                .filter(([k]) => ai || k !== 'ai_suggested')
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {t(v)}
                  </option>
                ))}
            </select>
          </Field>
          <Field label={t('content.facts.add.sourceDetail')}>
            <input
              name="sourceDetail"
              maxLength={500}
              placeholder={t('content.facts.add.sourceDetailPlaceholder')}
            />
          </Field>
        </div>
        <Field label={t('content.facts.add.key')}>
          <input
            name="key"
            placeholder={t('content.facts.add.keyPlaceholder')}
            pattern="[a-z][a-z0-9_]*(\.[a-z0-9_]+)*"
            title={t('content.facts.add.keyHelp')}
          />
          <span className="adm-sub">{t('content.facts.add.keyHelp')}</span>
        </Field>
      </AsyncForm>
    </Dialog>
  );
}
