'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';

type DataState = 'measured' | 'no_data' | 'not_connected';
type Mode = 'off' | 'consent_required' | 'anonymous';
type EvidenceSource = 'site_analytics' | 'search_console' | 'forms';

interface Metrics {
  clicks: number;
  impressions: number;
  position: number;
}
interface Proposal {
  id: string;
  kind: string;
  title: string;
  pageTitle: string | null;
  reason: string;
  evidence: { label: string; value: string; source: EvidenceSource; simulated: boolean }[];
  period: { start: string; end: string };
  expectedAction: string;
  changes: { field: string; label: string; from: string; to: string; editable: boolean }[];
  ops: unknown[] | null;
  link: { kind: 'forms' | 'studio' | 'publish'; label: string } | null;
  simulated: boolean;
}
interface Insights {
  period: { start: string; end: string; days: number };
  analytics: {
    mode: Mode;
    since: string | null;
    state: DataState;
    pageviews: number;
    entrances: number;
    bySource: { source: string; label: string; entrances: number }[];
    byReferrer: { host: string; source: string; entrances: number }[];
    byPage: { path: string; title: string | null; pageviews: number; entrances: number }[];
    byDevice: { device: string; pageviews: number }[];
  };
  forms: {
    state: DataState;
    submissions: number;
    duplicates: number;
    byForm: { sectionId: string; heading: string; submissions: number }[];
    deliveries: { total: number; sent: number; failed: number; waiting: number };
  };
  search: {
    available: boolean;
    simulated: boolean;
    state: 'not_connected' | 'pending_property' | 'connected' | 'error';
    property: string | null;
    lastSyncedAt: string | null;
    dataFrom: string | null;
    dataTo: string | null;
    error: { code: string; message: string } | null;
    dataState: DataState;
    clicks: number;
    impressions: number;
    ctr: number | null;
    position: number | null;
    topQueries: (Metrics & { query: string })[];
    topPages: (Metrics & { path: string })[];
  };
  proposals: Proposal[];
  draftRevisionId: string | null;
}
interface Property {
  siteUrl: string;
  permissionLevel: string;
  matchesSite: boolean;
}

const STATE: Record<DataState, { label: string; cls: string }> = {
  measured: { label: '実測', cls: 'adm-badge--ok' },
  no_data: { label: 'データなし', cls: 'adm-badge--warn' },
  not_connected: { label: '未接続', cls: '' },
};
const MODES: Record<Mode, { label: string; help: string }> = {
  off: { label: '計測しない', help: '公開ページに計測のスクリプトを入れません。' },
  consent_required: {
    label: '同意した訪問者だけ集計する（おすすめ）',
    help: '公開ページの下部で同意を確認し、「同意する」を選んだ訪問者だけを数えます。',
  },
  anonymous: {
    label: '同意の確認なしで匿名で集計する',
    help: 'Cookie・識別子を使わず件数だけを数えます。プライバシーポリシーで集計していることを知らせてください。',
  },
};
const SOURCE_LABEL: Record<EvidenceSource, string> = {
  site_analytics: 'サイト内計測',
  search_console: 'Google Search Console',
  forms: 'フォームの受信',
};
const DEVICE: Record<string, string> = {
  mobile: 'スマートフォン',
  desktop: 'パソコン',
  unknown: '不明',
};
const SEARCH_RESULT: Record<string, { ok: boolean; text: string }> = {
  choose: { ok: true, text: 'Google と接続しました。読み込むプロパティを選んでください' },
  denied: { ok: false, text: 'Google の同意画面で許可されませんでした' },
  failed: { ok: false, text: 'Google と接続できませんでした。もう一度お試しください' },
  unavailable: { ok: false, text: '検索データの接続は現在使えません' },
};

const n = (v: number) => v.toLocaleString('ja-JP');
const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);
const fmt = (s: string | null) =>
  s ? new Date(s).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' }) : '';

function StateBadge({ state, simulated }: { state: DataState; simulated?: boolean }) {
  if (state === 'measured' && simulated)
    return (
      <span className="adm-badge adm-badge--warn" data-state="simulated">
        模擬データ（実績ではありません）
      </span>
    );
  return (
    <span className={`adm-badge ${STATE[state].cls}`} data-state={state}>
      {STATE[state].label}
    </span>
  );
}

export function InsightsClient({
  orgId,
  orgSlug,
  siteId,
  canManage,
  canEdit,
  searchResult,
}: {
  orgId: string;
  orgSlug: string;
  siteId: string;
  canManage: boolean;
  canEdit: boolean;
  searchResult: string | null;
}) {
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const [days, setDays] = useState(28);
  const [data, setData] = useState<Insights | null>(null);
  const [properties, setProperties] = useState<Property[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    searchResult && SEARCH_RESULT[searchResult]?.ok ? SEARCH_RESULT[searchResult]!.text : null,
  );
  const [busy, setBusy] = useState(false);
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});

  const load = useCallback(async () => {
    const r = await apiFetch<{ insights: Insights }>(`${base}/insights?days=${days}`);
    setData(r.insights);
    if (r.insights.search.state === 'pending_property' && canManage) {
      const p = await apiFetch<{ properties: Property[] }>(`${base}/search-console/properties`);
      setProperties(p.properties);
    } else setProperties(null);
  }, [base, days, canManage]);
  useEffect(() => {
    if (searchResult && SEARCH_RESULT[searchResult] && !SEARCH_RESULT[searchResult]!.ok)
      setError(SEARCH_RESULT[searchResult]!.text);
    load().catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'));
  }, [load, searchResult]);

  async function act(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '失敗しました');
    } finally {
      setBusy(false);
    }
  }

  const setMode = (mode: Mode) =>
    act(async () => {
      await apiFetch(`${base}/analytics-settings`, { method: 'PUT', body: { mode } });
      return mode === 'off'
        ? '計測をやめました（数秒で公開ページに反映されます）'
        : '計測の方式を保存しました（数秒で公開ページに反映されます。再公開は不要です）';
    });

  const connect = () =>
    act(async () => {
      const r = await apiFetch<{ authorizeUrl: string }>(`${base}/search-console/connect`, {
        method: 'POST',
      });
      window.location.assign(r.authorizeUrl);
      return null;
    });

  const choose = (property: string) =>
    act(async () => {
      await apiFetch(`${base}/search-console/property`, { method: 'PUT', body: { property } });
      return '接続しました。検索データを取り込んでいます（数分かかることがあります）';
    });

  const disconnect = () =>
    act(async () => {
      if (!confirm('検索データの接続を外しますか？ 取り込んだデータも消えます')) return null;
      await apiFetch(`${base}/search-console`, { method: 'DELETE' });
      return '検索データの接続を外しました';
    });

  const apply = (p: Proposal) =>
    act(async () => {
      if (!data?.draftRevisionId) return null;
      const e = edits[p.id] ?? {};
      await apiFetch(`${base}/insights/apply`, {
        body: {
          proposalId: p.id,
          days,
          baseRevisionId: data.draftRevisionId,
          title: e['seo.title'],
          description: e['seo.description'],
        },
      });
      return `「${p.title}」を下書きに反映しました。制作スタジオで確認し、公開画面から公開してください`;
    });

  const a = data?.analytics;
  const f = data?.forms;
  const s = data?.search;

  return (
    <div className="adm-stack insights">
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="adm-alert adm-alert--ok">
          {notice}
        </div>
      )}

      <div className="adm-row" role="group" aria-label="期間">
        {[7, 28, 90].map((d) => (
          <button
            key={d}
            className={`adm-btn adm-btn--small${days === d ? ' adm-btn--primary' : ''}`}
            aria-pressed={days === d}
            onClick={() => setDays(d)}
          >
            直近{d}日
          </button>
        ))}
        {data && (
          <span className="adm-muted" data-testid="period">
            期間：{data.period.start} 〜 {data.period.end}（日本時間）
          </span>
        )}
      </div>

      {data === null || !a || !f || !s ? (
        <p className="adm-muted">読み込み中…</p>
      ) : (
        <>
          <section
            className="adm-card adm-stack"
            aria-label="サイト内計測"
            data-testid="analytics-card"
          >
            <div className="adm-row" style={{ justifyContent: 'space-between' }}>
              <h2 className="adm-h2" style={{ margin: 0 }}>
                流入と閲覧 <StateBadge state={a.state} />
              </h2>
              <span className="adm-muted">取得元：サイト内計測（Cookie なし）</span>
            </div>
            {a.state === 'not_connected' ? (
              <p className="adm-muted">計測していません。下の「計測の方式」で始められます。</p>
            ) : a.state === 'no_data' ? (
              <p className="adm-muted">
                期間中の閲覧はまだ記録されていません
                {a.since ? `（計測開始：${fmt(a.since)}）` : ''}
                。同意が必要な方式では、同意した訪問者だけを数えます。
              </p>
            ) : (
              <>
                <dl className="insights__figures">
                  <div>
                    <dt>流入（サイトの外から来た回数）</dt>
                    <dd data-testid="entrances">{n(a.entrances)}</dd>
                  </div>
                  <div>
                    <dt>閲覧数</dt>
                    <dd data-testid="pageviews">{n(a.pageviews)}</dd>
                  </div>
                  {a.byDevice.map((d) => (
                    <div key={d.device}>
                      <dt>{DEVICE[d.device] ?? d.device}の閲覧</dt>
                      <dd>{n(d.pageviews)}</dd>
                    </div>
                  ))}
                </dl>
                {a.mode === 'off' && (
                  <p className="adm-muted">
                    現在は計測をやめています（表示は計測していた日の値です）。
                  </p>
                )}
                <div className="insights__grid">
                  <table className="adm-table" data-testid="sources">
                    <caption>流入元</caption>
                    <thead>
                      <tr>
                        <th scope="col">流入元</th>
                        <th scope="col">流入</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.bySource.map((r) => (
                        <tr key={r.source}>
                          <td>{r.label}</td>
                          <td>{n(r.entrances)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <table className="adm-table">
                    <caption>よく見られたページ</caption>
                    <thead>
                      <tr>
                        <th scope="col">ページ</th>
                        <th scope="col">閲覧</th>
                        <th scope="col">流入</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.byPage.map((r) => (
                        <tr key={r.path}>
                          <td>
                            {r.title ?? (
                              <span className="adm-muted">（現在の公開版にないページ）</span>
                            )}
                            <div className="adm-muted">{r.path}</div>
                          </td>
                          <td>{n(r.pageviews)}</td>
                          <td>{n(r.entrances)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {a.byReferrer.length > 0 && (
                  <p className="adm-muted">
                    参照元：{a.byReferrer.map((r) => `${r.host}（${n(r.entrances)}）`).join('、')}
                  </p>
                )}
              </>
            )}
            <details open={a.mode === 'off'}>
              <summary>計測の方式（現在：{MODES[a.mode].label}）</summary>
              <fieldset className="adm-stack insights__modes" disabled={!canManage || busy}>
                <legend className="adm-muted">
                  どの方式でも Cookie・訪問者の識別子・IP
                  アドレスは保存せず、ブラウザーの「追跡しない」設定（Global Privacy Control・Do Not
                  Track）を尊重します。
                </legend>
                {(Object.keys(MODES) as Mode[]).map((m) => (
                  <label key={m} className="insights__mode">
                    <input
                      type="radio"
                      name="analytics-mode"
                      value={m}
                      checked={a.mode === m}
                      onChange={() => setMode(m)}
                    />
                    <span>
                      <strong>{MODES[m].label}</strong>
                      <span className="adm-muted"> {MODES[m].help}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {!canManage && <p className="adm-muted">方式を変えられるのは所有者・管理者です。</p>}
            </details>
          </section>

          <section className="adm-card adm-stack" aria-label="フォーム" data-testid="forms-card">
            <div className="adm-row" style={{ justifyContent: 'space-between' }}>
              <h2 className="adm-h2" style={{ margin: 0 }}>
                フォームの完了 <StateBadge state={f.state} />
              </h2>
              <span className="adm-muted">取得元：フォームの受信（同意の設定に関係なく記録）</span>
            </div>
            {f.state === 'not_connected' ? (
              <p className="adm-muted">公開中のページにフォームがありません。</p>
            ) : f.state === 'no_data' ? (
              <p className="adm-muted">期間中の送信はありません。</p>
            ) : (
              <>
                <dl className="insights__figures">
                  <div>
                    <dt>送信（重複を除く）</dt>
                    <dd data-testid="submissions">{n(f.submissions)}</dd>
                  </div>
                  <div>
                    <dt>同じ内容の再送（まとめた数）</dt>
                    <dd>{n(f.duplicates)}</dd>
                  </div>
                  <div>
                    <dt>通知・連携・資料の到達</dt>
                    <dd data-testid="delivery-rate">
                      {f.deliveries.total === 0
                        ? '送り先なし'
                        : `${n(f.deliveries.sent)} / ${n(f.deliveries.total)}`}
                    </dd>
                  </div>
                </dl>
                <ul className="insights__list">
                  {f.byForm.map((x) => (
                    <li key={x.sectionId}>
                      {x.heading}：{n(x.submissions)}件
                    </li>
                  ))}
                </ul>
                {(f.deliveries.failed > 0 || f.deliveries.waiting > 0) && (
                  <p className="adm-muted">
                    失敗 {n(f.deliveries.failed)} 件・送信待ち {n(f.deliveries.waiting)} 件。
                    <Link href={`/app/${orgSlug}/sites/${siteId}/forms`}>フォームの受信</Link>
                    で確認できます。
                  </p>
                )}
              </>
            )}
          </section>

          <section className="adm-card adm-stack" aria-label="検索データ" data-testid="search-card">
            <div className="adm-row" style={{ justifyContent: 'space-between' }}>
              <h2 className="adm-h2" style={{ margin: 0 }}>
                検索 <StateBadge state={s.dataState} simulated={s.simulated} />
              </h2>
              <span className="adm-muted">
                取得元：Google Search Console
                {s.property ? `（${s.property}）` : ''}
                {s.dataTo ? `・${s.dataTo} まで取り込み済み` : ''}
              </span>
            </div>
            {s.error && (
              <div className="adm-alert adm-alert--warn" role="status">
                {s.error.message}
              </div>
            )}
            {s.state === 'not_connected' || s.state === 'error' ? (
              <>
                <p className="adm-muted">
                  {s.available
                    ? 'Google Search Console と接続すると、検索結果での表示回数・クリック数・検索語を取り込みます（読み取りだけ）。'
                    : '検索データの接続は、運営者の設定が済むまで使えません。'}
                </p>
                {s.available && canManage && (
                  <div>
                    <button className="adm-btn adm-btn--primary" disabled={busy} onClick={connect}>
                      {s.state === 'error'
                        ? 'Google と接続し直す'
                        : 'Google Search Console と接続する'}
                    </button>
                    {s.simulated && (
                      <span className="adm-muted"> （開発・試験環境のため模擬の接続です）</span>
                    )}
                  </div>
                )}
              </>
            ) : s.state === 'pending_property' ? (
              <div className="adm-stack">
                <p>
                  接続した Google
                  アカウントで読めるプロパティから、このサイトのものを選んでください。
                </p>
                {properties === null ? (
                  <p className="adm-muted">読み込み中…</p>
                ) : properties.length === 0 ? (
                  <p className="adm-muted">
                    読めるプロパティがありません。Search Console
                    でサイトの所有確認をしてから接続し直してください。
                  </p>
                ) : (
                  <ul className="insights__list" data-testid="properties">
                    {properties.map((p) => (
                      <li key={p.siteUrl}>
                        <button
                          className="adm-btn adm-btn--small"
                          disabled={busy || !canManage}
                          onClick={() => choose(p.siteUrl)}
                        >
                          {p.siteUrl}
                        </button>{' '}
                        {p.matchesSite ? (
                          <span className="adm-badge adm-badge--ok">このサイト</span>
                        ) : (
                          <span className="adm-muted">このサイトのホスト名ではありません</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : s.dataState === 'no_data' ? (
              <p className="adm-muted">
                {s.lastSyncedAt
                  ? `期間中の検索データはありません（最終取り込み：${fmt(s.lastSyncedAt)}）。Search Console のデータは2〜3日遅れて届きます。`
                  : '検索データを取り込んでいます。しばらくしてから更新してください。'}
              </p>
            ) : (
              <>
                <dl className="insights__figures">
                  <div>
                    <dt>表示回数</dt>
                    <dd data-testid="impressions">{n(s.impressions)}</dd>
                  </div>
                  <div>
                    <dt>クリック数</dt>
                    <dd>{n(s.clicks)}</dd>
                  </div>
                  <div>
                    <dt>クリック率</dt>
                    <dd>{pct(s.ctr)}</dd>
                  </div>
                  <div>
                    <dt>平均掲載順位</dt>
                    <dd>{s.position === null ? '—' : s.position.toFixed(1)}</dd>
                  </div>
                </dl>
                <table className="adm-table" data-testid="queries">
                  <caption>よく表示された検索語</caption>
                  <thead>
                    <tr>
                      <th scope="col">検索語</th>
                      <th scope="col">表示</th>
                      <th scope="col">クリック</th>
                      <th scope="col">平均順位</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.topQueries.map((q) => (
                      <tr key={q.query}>
                        <td>{q.query}</td>
                        <td>{n(q.impressions)}</td>
                        <td>{n(q.clicks)}</td>
                        <td>{q.position.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {canManage && (s.state === 'connected' || s.state === 'pending_property') && (
              <div>
                <button className="adm-btn adm-btn--small" disabled={busy} onClick={disconnect}>
                  接続を外す
                </button>
              </div>
            )}
          </section>

          <section className="adm-card adm-stack" aria-label="改善案" data-testid="proposals">
            <h2 className="adm-h2">改善案</h2>
            {data.proposals.length === 0 ? (
              <p className="adm-muted" data-testid="proposals-empty">
                この期間のデータから出せる改善案はありません（少ないデータでは案を出しません）。
              </p>
            ) : (
              data.proposals.map((p) => (
                <article
                  key={p.id}
                  className="insights__proposal adm-stack"
                  data-testid="proposal"
                  data-kind={p.kind}
                >
                  <h3 className="insights__h3">
                    {p.title}
                    {p.simulated && (
                      <span className="adm-badge adm-badge--warn"> 模擬データに基づく案</span>
                    )}
                  </h3>
                  <p>{p.reason}</p>
                  <table className="adm-table insights__evidence">
                    <caption>
                      根拠（{p.period.start} 〜 {p.period.end}）
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">項目</th>
                        <th scope="col">値</th>
                        <th scope="col">取得元</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.evidence.map((e, i) => (
                        <tr key={i}>
                          <td>{e.label}</td>
                          <td>{e.value}</td>
                          <td>
                            {SOURCE_LABEL[e.source]}
                            {e.simulated && '（模擬）'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p>
                    <strong>期待する行動：</strong>
                    {p.expectedAction}
                  </p>
                  {p.changes.length > 0 && (
                    <div className="adm-stack">
                      <strong>適用する変更（下書きへ）</strong>
                      {p.changes.map((c) => (
                        <div key={c.field} className="insights__change">
                          <div className="adm-muted">{c.label}</div>
                          {c.editable ? (
                            <>
                              <div>
                                現在：<del>{c.from || '（なし）'}</del>
                              </div>
                              {c.field === 'seo.description' ? (
                                <textarea
                                  aria-label={`${c.label}の新しい文面`}
                                  defaultValue={c.to}
                                  rows={3}
                                  maxLength={300}
                                  disabled={!canEdit}
                                  onChange={(e) =>
                                    setEdits({
                                      ...edits,
                                      [p.id]: { ...edits[p.id], [c.field]: e.target.value },
                                    })
                                  }
                                />
                              ) : (
                                <input
                                  aria-label={`${c.label}の新しい文面`}
                                  defaultValue={c.to}
                                  maxLength={120}
                                  disabled={!canEdit}
                                  onChange={(e) =>
                                    setEdits({
                                      ...edits,
                                      [p.id]: { ...edits[p.id], [c.field]: e.target.value },
                                    })
                                  }
                                />
                              )}
                            </>
                          ) : (
                            <div>
                              <del>{c.from}</del> → <ins>{c.to}</ins>
                            </div>
                          )}
                        </div>
                      ))}
                      {p.changes.some((c) => c.editable) && (
                        <p className="adm-muted">文面を書き換えてから適用してください。</p>
                      )}
                    </div>
                  )}
                  <div className="adm-row">
                    {p.ops && canEdit && (
                      <button
                        className="adm-btn adm-btn--primary"
                        disabled={busy}
                        onClick={() => apply(p)}
                      >
                        下書きに適用
                      </button>
                    )}
                    {p.link && (
                      <Link
                        className="adm-btn"
                        href={
                          p.link.kind === 'forms'
                            ? `/app/${orgSlug}/sites/${siteId}/forms`
                            : p.link.kind === 'publish'
                              ? `/app/${orgSlug}/sites/${siteId}/publish`
                              : `/app/${orgSlug}/sites/${siteId}`
                        }
                      >
                        {p.link.label}
                      </Link>
                    )}
                  </div>
                </article>
              ))
            )}
          </section>
        </>
      )}
    </div>
  );
}
