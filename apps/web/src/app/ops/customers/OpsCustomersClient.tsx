'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Notice } from '@/components/Notice';
import { SamePageLink } from '@/components/SamePageLink';
import { Row, Rows, SettingsSection } from '@/components/Settings';
import { Skeleton } from '@/components/Skeleton';
import { useData, Waiting } from '@/components/useData';
import { useEarlyText } from '@/components/useEarlyText';
import { formatStorage } from '@/i18n/format';
import { apiFetch, ApiError } from '@/lib/api-client';
import { StopSections, type OpsMember, type OpsSite } from './StopSections';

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
  siteFound: string | null;
  members: number;
  openTickets: number;
  failedEvents: number;
  aiYenThisMonth: number;
  aiBudgetYen: number;
}
interface Detail {
  org: { id: string; name: string; slug: string; createdAt: string };
  owners: { name: string; email: string }[];
  sites: OpsSite[];
  members: OpsMember[];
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
  double: { subscriptions: string[] }[];
  failed: { orgId: string; error: string }[];
}

const STATE_CLS: Record<string, string> = {
  active: 'adm-badge--ok',
  canceling: 'adm-badge--warn',
  past_due: 'adm-badge--warn',
  restricted: 'adm-badge--danger',
  ended: 'adm-badge--danger',
};
const EVENT_STATUS: Record<string, string> = {
  received: '処理待ち',
  processed: '処理済み',
  ignored: '対象外',
  failed: '失敗',
};
const TICKET_STATUS: Record<string, string> = {
  open: '対応待ち',
  answered: '返信済み',
  closed: '解決済み',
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

function CustomerDetail({ orgId, ai }: { orgId: string; ai: boolean }) {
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

  async function reconcile() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await apiFetch<ReconcileResult>(`/api/v1/ops/customers/${orgId}/reconcile`, {
        body: {},
      });
      const changed = r.mismatched[0]?.changed ?? [];
      if (r.failed.length) setError(`照合に失敗しました：${r.failed[0]!.error}`);
      else if (r.double.length)
        setError(
          `個別の契約のほかに、決済サービスの契約が続いています（${r.double[0]!.subscriptions.join('、')}）。更新のたびに請求が起きるため、どちらかを終えてください（docs/OPERATIONS.md 13章）`,
        );
      else
        setResult(
          changed.length
            ? `決済サービスの状態に合わせました（${changed.join('、')}）`
            : '決済サービスの状態と一致しています',
        );
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '照合できませんでした');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SamePageLink className="adm-link adm-back" href="/ops/customers">
        一覧に戻る
      </SamePageLink>
      {error && <Notice kind="error">{error}</Notice>}
      {result && <Notice kind="ok">{result}</Notice>}
      {!detail && <h1 className="adm-h1">顧客管理</h1>}
      {!detail && !error && <Skeleton label="読み込み中" rows={8} />}
      {detail && (
        <>
          <div className="adm-titlerow ops-title">
            <h1 className="adm-h1">{detail.org.name}</h1>
            <span
              className={`adm-badge ${STATE_CLS[detail.entitlements.state] ?? ''}`}
              data-testid="ops-customer-state"
            >
              {detail.entitlements.stateLabel}
            </span>
          </div>

          <SettingsSection title="契約" help="照合の結果は、組織の監査履歴に残ります。">
            <Rows>
              <Row label="URL名">
                <code>{detail.org.slug}</code>
              </Row>
              <Row label="所有者">
                {detail.owners.length === 0
                  ? '—'
                  : detail.owners.map((o) => (
                      <div key={o.email}>
                        {o.name} <span className="adm-muted">{o.email}</span>
                      </div>
                    ))}
              </Row>
              <Row label="プラン">
                {detail.entitlements.planName}
                {detail.account?.source === 'manual' &&
                  `（個別の契約：${detail.account.manualNote ?? ''}）`}
              </Row>
              <Row label="期間の終わり">{d(detail.entitlements.periodEnd)}</Row>
              {detail.entitlements.graceUntil && (
                <Row label="支払いの猶予">{d(detail.entitlements.graceUntil)}まで</Row>
              )}
              {detail.entitlements.purgeAfter && (
                <Row label="データの削除">
                  {d(detail.entitlements.purgeAfter)}
                  {detail.entitlements.purged && '（削除済み）'}
                </Row>
              )}
              <Row label="公開サイト">
                {detail.entitlements.servesPublicSites ? '配信中' : '停止（410）'}
              </Row>
              <Row label="決済サービスの状態">
                {detail.account?.subscriptionStatus ?? '—'}
                {detail.account?.cancelAtPeriodEnd && '（期間末で解約）'}
              </Row>
              <Row label="決済サービスの顧客ID">
                <code>{detail.account?.stripeCustomerId ?? '—'}</code>
              </Row>
              <Row label="決済サービスの契約ID">
                <code>{detail.account?.stripeSubscriptionId ?? '—'}</code>
              </Row>
              <Row label="最後の照合">{d(detail.account?.syncedAt ?? null)}</Row>
            </Rows>
            <button className="adm-btn" disabled={busy} onClick={() => void reconcile()}>
              {busy ? '照合中…' : '決済サービスと照合する'}
            </button>
          </SettingsSection>

          <StopSections sites={detail.sites} members={detail.members} reload={load} />

          <SettingsSection title="利用量">
            <Rows>
              <Row label="サイト">
                {detail.usage.sites}件（上限{detail.entitlements.limits.sites}件）
              </Row>
              <Row label="独自ドメイン">
                {detail.usage.customDomains}件（上限{detail.entitlements.limits.customDomains}件）
              </Row>
              <Row label="メンバー（招待中を含む）">
                {detail.usage.members}人（上限{detail.entitlements.limits.members}人）
              </Row>
              <Row label="素材">
                {formatStorage(Math.ceil(detail.usage.storageBytes / 1024 / 1024), 'ja')}（上限{' '}
                {formatStorage(detail.entitlements.limits.storageMb, 'ja')}）
              </Row>
              {ai && <Row label="今月のAIの原価">{yen(detail.usage.aiYenThisMonth)}</Row>}
            </Rows>
          </SettingsSection>

          <SettingsSection title="請求書">
            {detail.invoices.length === 0 ? (
              <p className="adm-muted">ありません</p>
            ) : (
              <table className="adm-table adm-table--stack">
                <thead>
                  <tr>
                    <th>発行</th>
                    <th>番号</th>
                    <th>状態</th>
                    <th>理由</th>
                    <th className="adm-num">請求</th>
                    <th className="adm-num">支払い</th>
                    <th className="adm-num">返金</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.invoices.map((i) => (
                    <tr key={i.id}>
                      <td data-label="発行">{d(i.issuedAt)}</td>
                      <td data-label="番号">{i.number ?? '—'}</td>
                      <td data-label="状態">{i.status}</td>
                      <td data-label="理由">{i.billingReason ?? '—'}</td>
                      <td data-label="請求" className="adm-num">
                        {amount(i.total, i.currency)}
                      </td>
                      <td data-label="支払い" className="adm-num">
                        {amount(i.amountPaid, i.currency)}
                      </td>
                      <td data-label="返金" className="adm-num">
                        {i.refundedAmount ? amount(i.refundedAmount, i.currency) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </SettingsSection>

          <SettingsSection title="決済サービスからの通知" help="新しい順">
            {detail.events.length === 0 ? (
              <p className="adm-muted">ありません</p>
            ) : (
              <table className="adm-table adm-table--stack">
                <thead>
                  <tr>
                    <th>種類</th>
                    <th>状態</th>
                    <th className="adm-num">受信</th>
                    <th>発生</th>
                    <th>処理</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.events.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <code>{e.type}</code>
                        {e.error && <span className="adm-sub">{e.error.message}</span>}
                      </td>
                      <td data-label="状態">
                        <span
                          className={`adm-badge ${e.status === 'failed' ? 'adm-badge--danger' : e.status === 'processed' ? 'adm-badge--ok' : ''}`}
                        >
                          {EVENT_STATUS[e.status] ?? e.status}
                        </span>
                      </td>
                      <td data-label="受信" className="adm-num">
                        {e.deliveries}回
                      </td>
                      <td data-label="発生">{d(e.eventCreatedAt)}</td>
                      <td data-label="処理">{d(e.processedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </SettingsSection>

          <SettingsSection title="問い合わせ">
            {detail.tickets.length === 0 ? (
              <p className="adm-muted">ありません</p>
            ) : (
              <table className="adm-table adm-table--stack">
                <thead>
                  <tr>
                    <th>件名</th>
                    <th>状態</th>
                    <th>最終更新</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.tickets.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <a href={`/ops/support?ticket=${t.id}`}>{t.subject}</a>
                      </td>
                      <td data-label="状態">{TICKET_STATUS[t.status] ?? t.status}</td>
                      <td data-label="最終更新">{d(t.lastMessageAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </SettingsSection>
        </>
      )}
    </>
  );
}

/** @param ai The product has AI, so what it costs is shown */
export function OpsCustomersClient({ ai }: { ai: boolean }) {
  // The address says which customer is open
  const selected = useSearchParams().get('org');
  const [q, setQ] = useState('');
  const early = useEarlyText(setQ);
  const [query, setQuery] = useState('');
  const list = useData<{ managed: boolean; customers: CustomerRow[] }>(
    `/api/v1/ops/customers?q=${encodeURIComponent(query)}`,
  );
  if (selected) return <CustomerDetail key={selected} orgId={selected} ai={ai} />;

  const rows = list.failed ? null : list.data?.customers;

  return (
    <>
      <div className="adm-pagehead">
        <div>
          <h1 className="adm-h1">顧客管理</h1>
          <p className="adm-muted">
            個別の契約は、管理コマンド（<code>plan grant</code>・<code>plan revoke</code>
            ）で付与・取り消しします。
            {list.data?.managed === false &&
              'この環境は決済サービスを使っていないため、契約を管理しません。'}
          </p>
        </div>
        <form
          method="post"
          className="ops-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q);
          }}
        >
          <input
            ref={early}
            className="adm-input"
            type="search"
            aria-label="組織の名前・URL名、サイトのアドレス、メンバーのメールアドレスで探す"
            placeholder="名前・サイトのアドレス・メール"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="adm-btn">探す</button>
        </form>
      </div>
      {!rows && <Waiting on={[list]} rows={8} tall />}
      {rows?.length === 0 && <p className="adm-empty">該当する組織はありません</p>}
      {!!rows?.length && (
        <table className="adm-table adm-table--stack">
          <thead>
            <tr>
              <th>組織</th>
              <th>プラン</th>
              <th>状態</th>
              <th className="adm-num">メンバー</th>
              {ai && <th className="adm-num">今月のAI</th>}
              <th>要対応</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} data-testid={`customer-${c.slug}`}>
                <td>
                  <SamePageLink href={`/ops/customers?org=${c.id}`}>{c.name}</SamePageLink>
                  <span className="adm-sub">{c.slug}</span>
                  {c.siteFound && (
                    <span className="adm-sub">このアドレスのサイト：{c.siteFound}</span>
                  )}
                </td>
                <td data-label="プラン">
                  {c.planName}
                  {c.source === 'manual' && '（個別）'}
                </td>
                <td data-label="状態">
                  {/* "Free プラン" would only repeat the column before */}
                  {c.state !== 'free' && (
                    <span className={`adm-badge ${STATE_CLS[c.state] ?? ''}`}>{c.stateLabel}</span>
                  )}
                </td>
                <td data-label="メンバー" className="adm-num">
                  {c.members}人
                </td>
                {ai && (
                  <td data-label="今月のAI" className="adm-num">
                    {yen(c.aiYenThisMonth)}
                    <span className="adm-sub">上限{yen(c.aiBudgetYen)}</span>
                  </td>
                )}
                <td data-label={c.openTickets + c.failedEvents > 0 ? '要対応' : undefined}>
                  {c.openTickets > 0 && (
                    <span className="adm-badge adm-badge--warn">問い合わせ{c.openTickets}件</span>
                  )}
                  {c.failedEvents > 0 && (
                    <span className="adm-badge adm-badge--danger">
                      通知の失敗{c.failedEvents}件
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
