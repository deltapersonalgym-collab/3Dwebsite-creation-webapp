'use client';

import { useEffect, useRef, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';

type PlanKey = 'free' | 'starter' | 'business';
type State = 'unmanaged' | 'free' | 'active' | 'canceling' | 'past_due' | 'restricted' | 'ended';
interface Limits {
  sites: number;
  customDomains: number;
  members: number;
  storageMb: number;
  aiMonthlyBudgetYen: number;
}
interface Price {
  amount: number;
  currency: string;
  interval: 'day' | 'week' | 'month' | 'year';
  taxBehavior: 'inclusive' | 'exclusive' | 'unspecified';
}
export interface BillingOverview {
  managed: boolean;
  canManage: boolean;
  account: {
    state: State;
    stateLabel: string;
    plan: PlanKey;
    planName: string;
    source: 'stripe' | 'manual' | null;
    limits: Limits;
    canGrow: boolean;
    readOnly: boolean;
    servesPublicSites: boolean;
    periodEnd: string | null;
    graceUntil: string | null;
    endedAt: string | null;
    purgeAfter: string | null;
    purged: boolean;
    cancelAtPeriodEnd: boolean;
    hasPaymentAccount: boolean;
    syncedAt: string | null;
  };
  usage: { sites: number; customDomains: number; members: number; storageBytes: number };
  retentionDays: number;
  graceDays: number;
  plans: {
    key: PlanKey;
    name: string;
    description: string;
    limits: Limits;
    price: Price | null;
    overLimits: string[];
  }[];
  invoices: {
    id: string;
    number: string | null;
    status: string;
    currency: string;
    total: number;
    amountPaid: number;
    refundedAmount: number;
    periodStart: string | null;
    periodEnd: string | null;
    issuedAt: string;
    hostedInvoiceUrl: string | null;
  }[];
}

const STATE_BADGE: Record<State, string> = {
  unmanaged: '',
  free: '',
  active: 'adm-badge--ok',
  canceling: 'adm-badge--warn',
  past_due: 'adm-badge--warn',
  restricted: 'adm-badge--danger',
  ended: 'adm-badge--danger',
};

const INVOICE_STATUS: Record<string, { label: string; cls: string }> = {
  paid: { label: '支払い済み', cls: 'adm-badge--ok' },
  open: { label: '未払い', cls: 'adm-badge--warn' },
  uncollectible: { label: '回収不能', cls: 'adm-badge--danger' },
  void: { label: '無効', cls: '' },
  draft: { label: '作成中', cls: '' },
};

const INTERVAL: Record<Price['interval'], string> = {
  day: '日',
  week: '週',
  month: '月',
  year: '年',
};

/** 日付は日本時間で表示する（サーバーの描画と画面の表示で同じ日付にする） */
const date = (s: string | null) =>
  s ? new Date(s).toLocaleDateString('ja-JP', { dateStyle: 'long', timeZone: 'Asia/Tokyo' }) : '—';

function money(amount: number, currency: string) {
  // 円は最小単位が1円。そのほかの通貨は決済サービスの最小単位（1/100）で届く
  const zeroDecimal = ['jpy', 'krw', 'vnd'].includes(currency.toLowerCase());
  return new Intl.NumberFormat('ja-JP', {
    style: 'currency',
    currency: currency.toUpperCase(),
  }).format(zeroDecimal ? amount : amount / 100);
}

function priceText(p: Price) {
  const tax =
    p.taxBehavior === 'inclusive'
      ? '（税込）'
      : p.taxBehavior === 'exclusive'
        ? '（税別。消費税は決済画面で加算）'
        : '（税の扱いは決済画面で表示）';
  return `${money(p.amount, p.currency)}／${INTERVAL[p.interval]}${tax}`;
}

const mb = (bytes: number) => Math.ceil(bytes / 1024 / 1024);

function UsageRow({
  label,
  used,
  max,
  unit,
}: {
  label: string;
  used: number;
  max: number;
  unit: string;
}) {
  if (max === 0 && used === 0) {
    // プランの対象外（例：無料プランの独自ドメイン）。上限に達したようには見せない
    return (
      <tr>
        <th scope="row">{label}</th>
        <td className="adm-muted">このプランでは使えません</td>
      </tr>
    );
  }
  const over = used >= max;
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>
        <span className={over ? 'billing__over' : undefined}>
          {used.toLocaleString('ja-JP')}
          {unit}
        </span>{' '}
        <span className="adm-muted">
          ／ 上限 {max.toLocaleString('ja-JP')}
          {unit}
        </span>
        <meter
          className="billing__meter"
          min={0}
          max={Math.max(max, 1)}
          value={Math.min(used, Math.max(max, 1))}
          // 8割を超えたら注意（黄）、上限に達したら赤。文字の色（billing__over）とそろえる
          optimum={0}
          low={Math.max(max, 1) * 0.8}
          high={Math.max(max, 1) * 0.999}
          aria-label={`${label}の利用`}
        />
      </td>
    </tr>
  );
}

/** 契約の状態ごとの説明（公開サイト・管理画面がどうなっているか） */
function StateExplanation({ o }: { o: BillingOverview }) {
  const a = o.account;
  switch (a.state) {
    case 'unmanaged':
      return (
        <p className="adm-muted">
          この環境では契約・請求を管理していません。機能の上限はありません。
        </p>
      );
    case 'free':
      return (
        <p>
          無料プランです。有料のプランを申し込むと、サイト・独自ドメイン・メンバーを増やせます。
        </p>
      );
    case 'active':
      return a.source === 'manual' ? (
        <p>個別の契約です。プランの変更・解約は運営者にお問い合わせください。</p>
      ) : (
        <p>次回の更新日は {date(a.periodEnd)} です。更新日に自動でお支払いします。</p>
      );
    case 'canceling':
      return (
        <p>
          {date(a.periodEnd)}{' '}
          に契約が終わります。それまではこれまでどおり使えます。解約の予約はいつでも取り消せます。
        </p>
      );
    case 'past_due':
      return (
        <div role="alert" className="adm-alert adm-alert--warn">
          お支払いを確認できませんでした。{date(a.graceUntil)}{' '}
          までに支払い方法を更新してください。期限を過ぎると、公開・AI・追加を止めます（公開中のサイトはそのまま表示されます）。
        </div>
      );
    case 'restricted':
      return (
        <div role="alert" className="adm-alert adm-alert--error">
          お支払いが確認できないため、公開・AI・サイトやメンバーの追加を止めています。公開中のサイトの表示と編集は続けられます。支払い方法を更新すると、すぐに元に戻ります。
        </div>
      );
    case 'ended':
      return a.purged ? (
        <div role="alert" className="adm-alert adm-alert--error">
          契約が終了し、保持期間を過ぎたため、サイト・素材を削除しました。続けて使うには新しい組織を作成してください。
        </div>
      ) : (
        <div role="alert" className="adm-alert adm-alert--error">
          {date(a.endedAt)}{' '}
          に契約が終了しました。公開していたサイトは「このサイトは公開を終了しました」と表示しています。管理画面は閲覧のみです。
          <strong>{date(a.purgeAfter)}</strong>{' '}
          にサイト・素材を削除します。それまでに再び申し込めば、そのまま元に戻ります。
        </div>
      );
  }
}

export function BillingClient({
  orgId,
  orgSlug,
  initial,
  aiUsedYen,
}: {
  orgId: string;
  orgSlug: string;
  initial: BillingOverview;
  aiUsedYen: number;
}) {
  const [o, setO] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(
    null,
  );
  const base = `/api/v1/orgs/${orgId}/billing`;
  const a = o.account;

  const reload = async () => setO(await apiFetch<BillingOverview>(base));

  // 決済画面から戻ったとき：通知を待たずに契約を取り直す
  const returned = useRef(false);
  useEffect(() => {
    if (returned.current) return;
    returned.current = true;
    const q = new URLSearchParams(window.location.search);
    const result = q.get('checkout');
    if (!result) return;
    window.history.replaceState(null, '', `/app/${orgSlug}/billing`);
    if (result === 'canceled') {
      setMessage({ kind: 'warn', text: 'お申し込みを中断しました。料金は請求されていません。' });
      return;
    }
    const sessionId = q.get('session_id');
    if (result !== 'success' || !sessionId) return;
    setBusy('confirm');
    apiFetch<{ status: string }>(`${base}/checkout/confirm`, { body: { sessionId } })
      .then(async (r) => {
        await reload();
        setMessage(
          r.status === 'complete'
            ? { kind: 'ok', text: 'お申し込みが完了しました。ありがとうございます。' }
            : {
                kind: 'warn',
                text: 'お支払いを確認しています。反映まで少しお待ちください。',
              },
        );
      })
      .catch((e: unknown) =>
        setMessage({
          kind: 'error',
          text: e instanceof ApiError ? e.message : '申し込みの状態を確認できませんでした',
        }),
      )
      .finally(() => setBusy(null));
  }, []);

  // 決済画面から「戻る」で戻ったとき（ページが復元される）：準備中の表示を解く
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(null);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  async function act(key: string, fn: () => Promise<string | null>) {
    setBusy(key);
    setMessage(null);
    try {
      const ok = await fn();
      if (ok) setMessage({ kind: 'ok', text: ok });
    } catch (e) {
      setMessage({
        kind: 'error',
        text: e instanceof ApiError ? e.message : '処理できませんでした。再度お試しください',
      });
      if (e instanceof ApiError && e.status !== 0) await reload().catch(() => null);
    } finally {
      setBusy(null);
    }
  }

  const checkout = (plan: PlanKey) =>
    act(`checkout:${plan}`, async () => {
      const r = await apiFetch<{ url: string }>(`${base}/checkout`, { body: { plan } });
      window.location.assign(r.url);
      return null;
    });

  const change = (plan: PlanKey, name: string) =>
    act(`change:${plan}`, async () => {
      if (
        !window.confirm(
          `${name}プランに変更します。今の期間の残りの日数に応じて、差額をすぐに請求（または次回の請求から差し引き）します。よろしいですか？`,
        )
      )
        return null;
      setO(
        await apiFetch<BillingOverview>(`${base}/plan`, {
          body: { plan, requestId: crypto.randomUUID() },
        }),
      );
      return `${name}プランに変更しました。`;
    });

  const cancel = (on: boolean) =>
    act(on ? 'cancel' : 'resume', async () => {
      if (
        on &&
        !window.confirm(
          `${date(a.periodEnd)} に契約を終了します。終了後、公開中のサイトは表示を止め、${o.retentionDays}日後にデータを削除します。よろしいですか？`,
        )
      )
        return null;
      setO(await apiFetch<BillingOverview>(`${base}/cancel`, { body: { cancel: on } }));
      return on
        ? `解約を予約しました。${date(a.periodEnd)} まではこれまでどおり使えます。`
        : '解約の予約を取り消しました。';
    });

  const portal = () =>
    act('portal', async () => {
      const r = await apiFetch<{ url: string }>(`${base}/portal`, { body: {} });
      window.location.assign(r.url);
      return null;
    });

  const paid = ['active', 'canceling', 'past_due', 'restricted'].includes(a.state);
  const manual = a.source === 'manual';
  const canAct = o.managed && o.canManage && !manual && !a.purged;
  const limits = a.limits;

  return (
    <div className="adm-stack">
      {message && (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`adm-alert adm-alert--${message.kind}`}
        >
          {message.text}
        </div>
      )}
      {busy === 'confirm' && (
        <div role="status" className="adm-alert adm-alert--warn">
          お申し込みの状態を確認しています…
        </div>
      )}

      <section className="adm-card adm-stack" aria-labelledby="billing-current">
        <div className="adm-row" style={{ justifyContent: 'space-between' }}>
          <h2 id="billing-current" className="adm-h2" style={{ margin: 0 }}>
            現在の契約
          </h2>
          <span className={`adm-badge ${STATE_BADGE[a.state]}`} data-testid="billing-state">
            {a.stateLabel}
          </span>
        </div>
        {o.managed && (
          <p style={{ margin: 0 }}>
            プラン：
            <strong data-testid="billing-plan">
              {a.state === 'ended' ? 'なし（契約終了）' : a.planName}
            </strong>
            {manual && <span className="adm-badge"> 個別の契約</span>}
          </p>
        )}
        <StateExplanation o={o} />
        {o.managed && !o.canManage && (
          <p className="adm-muted">契約の申込・変更・解約は、組織の所有者だけが行えます。</p>
        )}
        {canAct && (
          <div className="adm-row">
            {(a.state === 'past_due' || a.state === 'restricted') && (
              <button
                className="adm-btn adm-btn--primary"
                disabled={!!busy}
                onClick={() => void portal()}
              >
                支払い方法を更新する
              </button>
            )}
            {a.state === 'canceling' && (
              <button
                className="adm-btn adm-btn--primary"
                disabled={!!busy}
                onClick={() => void cancel(false)}
              >
                解約の予約を取り消す
              </button>
            )}
            {a.hasPaymentAccount && a.state !== 'past_due' && a.state !== 'restricted' && (
              <button className="adm-btn" disabled={!!busy} onClick={() => void portal()}>
                支払い方法・領収書を管理
              </button>
            )}
            {(a.state === 'active' || a.state === 'past_due' || a.state === 'restricted') && (
              <button
                className="adm-btn adm-btn--danger"
                disabled={!!busy}
                onClick={() => void cancel(true)}
              >
                期間の終わりで解約する
              </button>
            )}
          </div>
        )}
      </section>

      {o.managed && (
        <section className="adm-card" aria-labelledby="billing-usage">
          <h2 id="billing-usage" className="adm-h2">
            利用量と上限
          </h2>
          <table className="adm-table billing__usage">
            <tbody>
              <UsageRow label="サイト" used={o.usage.sites} max={limits.sites} unit="件" />
              <UsageRow
                label="独自ドメイン"
                used={o.usage.customDomains}
                max={limits.customDomains}
                unit="件"
              />
              <UsageRow
                label="メンバー（招待中を含む）"
                used={o.usage.members}
                max={limits.members}
                unit="人"
              />
              <UsageRow
                label="素材の保存容量"
                used={mb(o.usage.storageBytes)}
                max={limits.storageMb}
                unit="MB"
              />
              <UsageRow
                label="今月のAIの利用"
                used={Math.ceil(aiUsedYen)}
                max={limits.aiMonthlyBudgetYen}
                unit="円"
              />
            </tbody>
          </table>
          <p className="adm-muted" style={{ marginBottom: 0 }}>
            上限に達すると、その項目の追加・AIの依頼を受け付けません。すでにあるサイトの表示・編集は続けられます。
          </p>
        </section>
      )}

      {o.managed && (
        <section aria-labelledby="billing-plans" className="adm-stack">
          <h2 id="billing-plans" className="adm-h2" style={{ margin: 0 }}>
            プラン
          </h2>
          <ul className="billing__plans">
            {o.plans.map((p) => {
              const current = p.key === a.plan && a.state !== 'ended';
              const paidPlan = p.key !== 'free';
              return (
                <li
                  key={p.key}
                  className={`adm-card adm-stack billing__plan${current ? ' billing__plan--current' : ''}`}
                  data-testid={`plan-${p.key}`}
                >
                  <div className="adm-row" style={{ justifyContent: 'space-between' }}>
                    <h3 className="adm-h2" style={{ margin: 0 }}>
                      {p.name}
                    </h3>
                    {current && <span className="adm-badge adm-badge--ok">ご利用中</span>}
                  </div>
                  <p className="billing__price">
                    {!paidPlan
                      ? '￥0／月'
                      : p.price
                        ? priceText(p.price)
                        : '料金を取得できませんでした（時間をおいて再読み込みしてください）'}
                  </p>
                  <p className="adm-muted" style={{ margin: 0 }}>
                    {p.description}
                  </p>
                  <ul className="billing__limits">
                    <li>サイト {p.limits.sites}件</li>
                    <li>
                      独自ドメイン{' '}
                      {p.limits.customDomains === 0 ? 'なし' : `${p.limits.customDomains}件`}
                    </li>
                    <li>メンバー {p.limits.members}人</li>
                    <li>素材 {(p.limits.storageMb / 1000).toLocaleString('ja-JP')}GB</li>
                    <li>AI 月{p.limits.aiMonthlyBudgetYen.toLocaleString('ja-JP')}円分</li>
                  </ul>
                  {canAct && paidPlan && !current && p.overLimits.length > 0 && paid && (
                    <p className="adm-muted" style={{ margin: 0 }}>
                      今の利用量が上限を超えています：{p.overLimits.join('、')}
                    </p>
                  )}
                  {canAct && paidPlan && !paid && (
                    <button
                      className="adm-btn adm-btn--primary"
                      disabled={!!busy || !p.price}
                      onClick={() => void checkout(p.key)}
                    >
                      {busy === `checkout:${p.key}` ? '決済画面を準備中…' : `${p.name}を申し込む`}
                    </button>
                  )}
                  {canAct && paidPlan && paid && !current && (
                    <button
                      className="adm-btn"
                      disabled={
                        !!busy ||
                        !p.price ||
                        p.overLimits.length > 0 ||
                        a.state === 'past_due' ||
                        a.state === 'restricted'
                      }
                      onClick={() => void change(p.key, p.name)}
                    >
                      {busy === `change:${p.key}` ? '変更中…' : `${p.name}に変更`}
                    </button>
                  )}
                  {canAct && !paidPlan && a.state === 'active' && (
                    <p className="adm-muted" style={{ margin: 0 }}>
                      無料プランに戻すには、期間の終わりで解約してください。
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {manual && (
            <p className="adm-muted">
              個別の契約のため、プランの変更は
              <a href={`/app/${orgSlug}/support`}>問い合わせ</a>からご連絡ください。
            </p>
          )}
          <p className="adm-muted" style={{ margin: 0 }}>
            お支払いはクレジットカードで、決済サービスの画面で行います。カード番号はこのサービスに保存しません。
            契約が終わると公開中のサイトの表示を止め、{o.retentionDays}
            日後にサイト・素材を削除します（それまでに再び申し込めば元に戻ります）。お支払いができなかったときは
            {o.graceDays}日の猶予の後、公開・AI・追加を止めます。
          </p>
        </section>
      )}

      {o.managed && (
        <section className="adm-card" aria-labelledby="billing-invoices">
          <h2 id="billing-invoices" className="adm-h2">
            請求書
          </h2>
          {o.invoices.length === 0 ? (
            <p className="adm-muted" style={{ margin: 0 }}>
              まだ請求はありません。
            </p>
          ) : (
            <table className="adm-table ext-table">
              <thead>
                <tr>
                  <th>発行日</th>
                  <th>番号</th>
                  <th>金額</th>
                  <th>状態</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {o.invoices.map((i) => {
                  const s = INVOICE_STATUS[i.status] ?? { label: i.status, cls: '' };
                  return (
                    <tr key={i.id}>
                      <td data-label="発行日">{date(i.issuedAt)}</td>
                      <td data-label="番号">{i.number ?? '—'}</td>
                      <td data-label="金額">
                        {money(i.total, i.currency)}
                        {i.refundedAmount > 0 && (
                          <span className="adm-muted">
                            （返金 {money(i.refundedAmount, i.currency)}）
                          </span>
                        )}
                      </td>
                      <td data-label="状態">
                        <span className={`adm-badge ${s.cls}`}>{s.label}</span>
                      </td>
                      <td>
                        {i.hostedInvoiceUrl && (
                          <a href={i.hostedInvoiceUrl} target="_blank" rel="noreferrer noopener">
                            請求書を表示
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
