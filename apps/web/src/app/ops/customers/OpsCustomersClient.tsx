'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';

interface CustomerRow {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  state: string;
  stateLabel: string;
  plan: string;
  planName: string;
  source: 'stripe' | 'manual' | null;
  subscriptionStatus: string | null;
  periodEnd: string | null;
  purgeAfter: string | null;
  syncedAt: string | null;
  members: number;
  openTickets: number;
  failedEvents: number;
  aiYenThisMonth: number;
  aiBudgetYen: number;
}
interface Detail {
  org: { id: string; name: string; slug: string; createdAt: string };
  owners: { name: string; email: string }[];
  entitlements: {
    state: string;
    stateLabel: string;
    planName: string;
    limits: { sites: number; customDomains: number; members: number; storageMb: number };
    canGrow: boolean;
    readOnly: boolean;
    servesPublicSites: boolean;
    periodEnd: string | null;
    graceUntil: string | null;
    purgeAfter: string | null;
    purged: boolean;
  };
  account: {
    source: string | null;
    subscriptionStatus: string | null;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
    cancelAtPeriodEnd: boolean;
    pastDueSince: string | null;
    endedAt: string | null;
    manualNote: string | null;
    syncedAt: string | null;
  } | null;
  usage: {
    sites: number;
    customDomains: number;
    members: number;
    storageBytes: number;
    aiYenThisMonth: number;
  };
  invoices: {
    id: string;
    number: string | null;
    status: string;
    total: number;
    amountPaid: number;
    refundedAmount: number;
    currency: string;
    billingReason: string | null;
    issuedAt: string;
  }[];
  events: {
    id: string;
    type: string;
    status: string;
    deliveries: number;
    error: { code: string; message: string } | null;
    eventCreatedAt: string;
    processedAt: string | null;
  }[];
  tickets: { id: string; subject: string; status: string; lastMessageAt: string }[];
}
interface ReconcileResult {
  checked: number;
  mismatched: { orgId: string | null; changed: string[] }[];
  failed: { orgId: string; error: string }[];
}

const STATE_CLS: Record<string, string> = {
  active: 'adm-badge--ok',
  canceling: 'adm-badge--warn',
  past_due: 'adm-badge--warn',
  restricted: 'adm-badge--danger',
  ended: 'adm-badge--danger',
};
const d = (s: string | null) =>
  s
    ? new Date(s).toLocaleString('ja-JP', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Asia/Tokyo',
      })
    : '—';
const yen = (n: number) => `${Math.round(n).toLocaleString('ja-JP')}円`;
const amount = (n: number, c: string) =>
  ['jpy', 'krw', 'vnd'].includes(c.toLowerCase())
    ? `${n.toLocaleString('ja-JP')} ${c.toUpperCase()}`
    : `${(n / 100).toLocaleString('ja-JP')} ${c.toUpperCase()}`;

function CustomerDetail({ orgId, onBack }: { orgId: string; onBack: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setDetail(await apiFetch<Detail>(`/api/v1/ops/customers/${orgId}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '読み込めませんでした');
    }
  }, [orgId]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="adm-stack" aria-labelledby="ops-customer">
      <button className="adm-btn adm-btn--small" style={{ justifySelf: 'start' }} onClick={onBack}>
        ← 一覧に戻る
      </button>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      {result && (
        <div role="status" className="adm-alert adm-alert--ok">
          {result}
        </div>
      )}
      {detail && (
        <>
          <div className="adm-card adm-stack">
            <div className="adm-row" style={{ justifyContent: 'space-between' }}>
              <h2 id="ops-customer" className="adm-h2" style={{ margin: 0 }}>
                {detail.org.name}
              </h2>
              <span
                className={`adm-badge ${STATE_CLS[detail.entitlements.state] ?? ''}`}
                data-testid="ops-customer-state"
              >
                {detail.entitlements.stateLabel}
              </span>
            </div>
            <dl className="forms-admin__fields">
              <dt>組織のURL名</dt>
              <dd>
                <code>{detail.org.slug}</code>
              </dd>
              <dt>所有者</dt>
              <dd>{detail.owners.map((o) => `${o.name}（${o.email}）`).join('、') || '—'}</dd>
              <dt>プラン</dt>
              <dd>
                {detail.entitlements.planName}
                {detail.account?.source === 'manual' &&
                  `（個別の契約：${detail.account.manualNote ?? ''}）`}
              </dd>
              <dt>決済サービスの状態</dt>
              <dd>
                {detail.account?.subscriptionStatus ?? '—'}
                {detail.account?.cancelAtPeriodEnd && '（期間末で解約）'}
              </dd>
              <dt>顧客ID／契約ID</dt>
              <dd>
                <code>{detail.account?.stripeCustomerId ?? '—'}</code>／
                <code>{detail.account?.stripeSubscriptionId ?? '—'}</code>
              </dd>
              <dt>期間の終わり</dt>
              <dd>{d(detail.entitlements.periodEnd)}</dd>
              {detail.entitlements.graceUntil && (
                <>
                  <dt>支払いの猶予</dt>
                  <dd>{d(detail.entitlements.graceUntil)} まで</dd>
                </>
              )}
              {detail.entitlements.purgeAfter && (
                <>
                  <dt>データの削除</dt>
                  <dd>
                    {d(detail.entitlements.purgeAfter)}
                    {detail.entitlements.purged && '（削除済み）'}
                  </dd>
                </>
              )}
              <dt>公開サイトの配信</dt>
              <dd>{detail.entitlements.servesPublicSites ? '配信中' : '停止（410）'}</dd>
              <dt>最後の照合</dt>
              <dd>{d(detail.account?.syncedAt ?? null)}</dd>
            </dl>
            <div className="adm-row">
              <button
                className="adm-btn"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  setResult(null);
                  try {
                    const r = await apiFetch<ReconcileResult>(
                      `/api/v1/ops/customers/${orgId}/reconcile`,
                      { body: {} },
                    );
                    const changed = r.mismatched[0]?.changed ?? [];
                    setResult(
                      r.failed.length
                        ? `照合に失敗しました：${r.failed[0]!.error}`
                        : changed.length
                          ? `決済サービスの状態に合わせました（${changed.join('、')}）`
                          : '決済サービスの状態と一致しています',
                    );
                    await load();
                  } catch (e) {
                    setError(e instanceof ApiError ? e.message : '照合できませんでした');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? '照合中…' : '決済サービスと照合する'}
              </button>
            </div>
          </div>

          <div className="adm-card">
            <h3 className="adm-h2">利用量</h3>
            <dl className="forms-admin__fields">
              <dt>サイト</dt>
              <dd>
                {detail.usage.sites}／{detail.entitlements.limits.sites}件
              </dd>
              <dt>独自ドメイン</dt>
              <dd>
                {detail.usage.customDomains}／{detail.entitlements.limits.customDomains}件
              </dd>
              <dt>メンバー（招待中を含む）</dt>
              <dd>
                {detail.usage.members}／{detail.entitlements.limits.members}人
              </dd>
              <dt>素材</dt>
              <dd>
                {Math.ceil(detail.usage.storageBytes / 1024 / 1024).toLocaleString('ja-JP')}／
                {detail.entitlements.limits.storageMb.toLocaleString('ja-JP')}MB
              </dd>
              <dt>今月のAIの原価</dt>
              <dd>{yen(detail.usage.aiYenThisMonth)}</dd>
            </dl>
          </div>

          <div className="adm-card">
            <h3 className="adm-h2">請求書</h3>
            {detail.invoices.length === 0 ? (
              <p className="adm-muted">ありません</p>
            ) : (
              <table className="adm-table ext-table">
                <thead>
                  <tr>
                    <th>発行</th>
                    <th>番号</th>
                    <th>状態</th>
                    <th>請求</th>
                    <th>支払い</th>
                    <th>返金</th>
                    <th>理由</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.invoices.map((i) => (
                    <tr key={i.id}>
                      <td data-label="発行">{d(i.issuedAt)}</td>
                      <td data-label="番号">{i.number ?? '—'}</td>
                      <td data-label="状態">{i.status}</td>
                      <td data-label="請求">{amount(i.total, i.currency)}</td>
                      <td data-label="支払い">{amount(i.amountPaid, i.currency)}</td>
                      <td data-label="返金">
                        {i.refundedAmount ? amount(i.refundedAmount, i.currency) : '—'}
                      </td>
                      <td data-label="理由">{i.billingReason ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="adm-card">
            <h3 className="adm-h2">決済サービスからの通知（新しい順）</h3>
            {detail.events.length === 0 ? (
              <p className="adm-muted">ありません</p>
            ) : (
              <table className="adm-table ext-table">
                <thead>
                  <tr>
                    <th>種類</th>
                    <th>状態</th>
                    <th>受信回数</th>
                    <th>発生</th>
                    <th>処理</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.events.map((e) => (
                    <tr key={e.id}>
                      <td data-label="種類">
                        <code>{e.type}</code>
                      </td>
                      <td data-label="状態">
                        <span
                          className={`adm-badge ${e.status === 'failed' ? 'adm-badge--danger' : e.status === 'processed' ? 'adm-badge--ok' : ''}`}
                        >
                          {e.status}
                        </span>
                        {e.error && <div className="ext-admin__error">{e.error.message}</div>}
                      </td>
                      <td data-label="受信回数">{e.deliveries}</td>
                      <td data-label="発生">{d(e.eventCreatedAt)}</td>
                      <td data-label="処理">{d(e.processedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="adm-card">
            <h3 className="adm-h2">問い合わせ</h3>
            {detail.tickets.length === 0 ? (
              <p className="adm-muted">ありません</p>
            ) : (
              <ul className="adm-list">
                {detail.tickets.map((t) => (
                  <li key={t.id}>
                    <a href={`/ops/support?ticket=${t.id}`}>{t.subject}</a>{' '}
                    <span className="adm-muted">
                      {t.status}・{d(t.lastMessageAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

export function OpsCustomersClient() {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<CustomerRow[] | null>(null);
  const [managed, setManaged] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const search = useCallback(async (query: string) => {
    setError(null);
    try {
      const r = await apiFetch<{ managed: boolean; customers: CustomerRow[] }>(
        `/api/v1/ops/customers?q=${encodeURIComponent(query)}`,
      );
      setRows(r.customers);
      setManaged(r.managed);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '読み込めませんでした');
    }
  }, []);
  useEffect(() => {
    const org = new URLSearchParams(window.location.search).get('org');
    if (org) setSelected(org);
    void search('');
  }, [search]);

  const select = (id: string | null) => {
    setSelected(id);
    window.history.replaceState(null, '', id ? `/ops/customers?org=${id}` : '/ops/customers');
  };

  if (selected) return <CustomerDetail orgId={selected} onBack={() => select(null)} />;

  return (
    <div className="adm-stack">
      {!managed && (
        <div className="adm-alert adm-alert--warn">
          この環境は決済サービスを使っていません（契約の管理なし）。
        </div>
      )}
      <form
        className="adm-row"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void search(q);
        }}
      >
        <input
          className="adm-input"
          style={{ maxWidth: 320 }}
          aria-label="組織の名前・URL名で探す"
          placeholder="組織の名前・URL名"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="adm-btn">探す</button>
      </form>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      {rows && (
        <div className="adm-card">
          <table className="adm-table ext-table">
            <thead>
              <tr>
                <th>組織</th>
                <th>契約</th>
                <th>メンバー</th>
                <th>今月のAI</th>
                <th>要対応</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} data-testid={`customer-${c.slug}`}>
                  <td data-label="組織">
                    <a
                      href={`/ops/customers?org=${c.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        select(c.id);
                      }}
                    >
                      {c.name}
                    </a>{' '}
                    <span className="adm-muted">{c.slug}</span>
                  </td>
                  <td data-label="契約">
                    <span className={`adm-badge ${STATE_CLS[c.state] ?? ''}`}>{c.stateLabel}</span>{' '}
                    {c.planName}
                    {c.source === 'manual' && '（個別）'}
                  </td>
                  <td data-label="メンバー">{c.members}人</td>
                  <td data-label="今月のAI">
                    {yen(c.aiYenThisMonth)}／{yen(c.aiBudgetYen)}
                  </td>
                  <td data-label="要対応">
                    {c.openTickets > 0 && (
                      <span className="adm-badge adm-badge--warn">問い合わせ {c.openTickets}</span>
                    )}{' '}
                    {c.failedEvents > 0 && (
                      <span className="adm-badge adm-badge--danger">
                        通知の失敗 {c.failedEvents}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <p className="adm-muted">見つかりませんでした</p>}
        </div>
      )}
    </div>
  );
}
