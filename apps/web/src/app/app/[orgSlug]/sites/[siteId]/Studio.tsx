'use client';

import {
  BASIC_SECTION_TYPES,
  createExtensionBlockSection,
  createPage,
  createSection,
  newId,
  sectionLabel,
  type AssetRef,
  type Change,
  type EditOp,
  type Page,
  type SiteDocument,
} from '@mirai/site-schema';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { SitePage } from '@/site-renderer/SitePage';
import type { RenderContext } from '@/site-renderer/types';
import { AiPanel, type AiRun, type AiTarget } from './AiPanel';
import { PageSettings } from './PageSettings';
import { SceneEditor } from './SceneEditor';
import { SectionEditor } from './SectionEditor';
import { ThemeEditor } from './ThemeEditor';
import {
  SOURCE_LABELS,
  type DraftPayload,
  type EditResponse,
  type RevisionMeta,
  type StudioExtension,
} from './studio-types';

/** プレビューの設計幅。枠が狭い場合は縮小表示し、端末別レイアウト（コンテナ幅で判定）は設計幅で決まる。 */
const PREVIEW_WIDTH = { desktop: 1280, mobile: 390 } as const;

/** 要素の幅・高さを監視する */
function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

const SECTION_TYPE_LABELS: Record<string, string> = {
  hero: 'メインビジュアル',
  text: '本文',
  features: '特長',
  specs: '仕様表',
  gallery: 'ギャラリー',
  cases: '事例',
  cta: '行動の呼びかけ',
  contact_form: 'フォーム',
  faq: 'よくある質問',
  extension_block: '拡張のブロック',
};
const PAGE_KINDS: Record<Page['kind'], string> = {
  home: 'トップ',
  product: '製品',
  service: 'サービス',
  case: '事例',
  about: '会社案内',
  contact: 'お問い合わせ',
  custom: 'その他',
};

interface ConflictState {
  ops: EditOp[];
  summary?: string;
  message: string;
  overlapping: string[];
}

export function Studio(props: {
  orgId: string;
  orgSlug: string;
  siteId: string;
  canEdit: boolean;
  /** ブランドの固定・解除ができる（所有者・管理者。M09） */
  canManageBrand?: boolean;
  /** ブランド（色・書体・ロゴ）が固定されている（M09） */
  brandLocked?: boolean;
  initial: DraftPayload;
  illustrativeAssetIds: string[];
  extensions: StudioExtension[];
}) {
  const base = `/api/v1/orgs/${props.orgId}/sites/${props.siteId}`;
  const [doc, setDoc] = useState<SiteDocument>(props.initial.document);
  const [head, setHead] = useState(props.initial.revision);
  const [pageId, setPageId] = useState(props.initial.document.pages[0]!.id);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; changes: Change[] } | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [tab, setTab] = useState<'pages' | 'design' | 'history'>('pages');
  const [revisions, setRevisions] = useState<RevisionMeta[]>([]);
  const [detail, setDetail] = useState<{ id: string; changes: Change[] } | null>(null);
  const [editorKey, setEditorKey] = useState(0);
  const [brandLocked, setBrandLocked] = useState(!!props.brandLocked);
  const readOnly = !props.canEdit;
  const [frameRef, frame] = useSize<HTMLDivElement>();
  const [canvasRef, canvas] = useSize<HTMLDivElement>();
  const designWidth = PREVIEW_WIDTH[device];
  const scale = frame.width > 0 ? Math.min(1, frame.width / designWidth) : 1;

  const page = doc.pages.find((p) => p.id === pageId) ?? doc.pages[0]!;

  // 狭い画面（スマホで管理画面を開いた場合）はスマホのプレビューから始める
  useEffect(() => {
    if (window.matchMedia('(max-width: 700px)').matches) setDevice('mobile');
  }, []);

  const loadRevisions = useCallback(async () => {
    const r = await apiFetch<{ revisions: RevisionMeta[] }>(`${base}/revisions`);
    setRevisions(r.revisions);
    return r.revisions;
  }, [base]);
  useEffect(() => {
    loadRevisions().catch(() => undefined);
  }, [loadRevisions]);

  function applyResult(r: EditResponse, text: string) {
    setDoc(r.document);
    setHead(r.revision);
    setEditorKey((k) => k + 1);
    setNotice(
      r.changed ? { text, changes: r.changes } : { text: '変更はありませんでした', changes: [] },
    );
    void loadRevisions();
  }

  const commit = useCallback(
    async (ops: EditOp[], summary?: string, rebase = false): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        const r = await apiFetch<EditResponse>(`${base}/edits`, {
          body: { baseRevisionId: head.id, ops, summary, rebase },
        });
        setConflict(null);
        applyResult(r, r.rebased ? '最新版に再適用して保存しました' : '保存しました');
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'revision_conflict') {
          const d = e.details as { overlappingTargets?: string[] } | null;
          setConflict({
            ops,
            summary,
            message: e.message,
            overlapping: d?.overlappingTargets ?? [],
          });
        } else {
          setError(e instanceof ApiError ? e.message : '保存できませんでした');
        }
        return false;
      } finally {
        setBusy(false);
      }
    },
    [base, head.id],
  );

  async function reloadLatest() {
    setBusy(true);
    try {
      const d = await apiFetch<DraftPayload>(base);
      setDoc(d.document);
      setHead(d.revision);
      setConflict(null);
      setEditorKey((k) => k + 1);
      setNotice({ text: `最新の版（版 ${d.revision.number}）を読み込みました`, changes: [] });
      await loadRevisions();
    } finally {
      setBusy(false);
    }
  }

  async function revisionAction(rev: RevisionMeta, kind: 'undo' | 'restore', force = false) {
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<EditResponse>(`${base}/revisions/${rev.id}/${kind}`, {
        body: { baseRevisionId: head.id, force },
      });
      applyResult(
        r,
        kind === 'undo'
          ? `版 ${rev.number} の変更を取り消しました`
          : `版 ${rev.number} を復元しました`,
      );
    } catch (e) {
      if (e instanceof ApiError && e.code === 'undo_conflict') {
        if (confirm(`${e.message}\n後の変更を上書きして取り消しますか？`)) {
          setBusy(false);
          return revisionAction(rev, kind, true);
        }
      } else if (e instanceof ApiError && e.code === 'revision_conflict') {
        setError('他の変更が保存されています。最新を読み込んでから操作してください');
      } else {
        setError(e instanceof ApiError ? e.message : '操作できませんでした');
      }
    } finally {
      setBusy(false);
    }
  }

  /** AIの結果（サーバーで保存済みの新しい版）を読み込む */
  const onAiApplied = useCallback(
    async (run: AiRun) => {
      const d = await apiFetch<DraftPayload>(base);
      setDoc(d.document);
      setHead(d.revision);
      setConflict(null);
      setError(null);
      setEditorKey((k) => k + 1);
      setNotice({
        text: `AIの変更を反映しました（版 ${d.revision.number}）`,
        changes: (run.changes ?? []).map((c) => ({ ...c, kind: 'modified' }) as Change),
      });
      if (!d.document.pages.some((p) => p.id === pageId)) setPageId(d.document.pages[0]!.id);
      await loadRevisions();
    },
    [base, pageId, loadRevisions],
  );

  async function undoById(revisionId: string) {
    const list = await loadRevisions();
    const rev = list.find((r) => r.id === revisionId);
    if (rev) await revisionAction(rev, 'undo');
  }

  const lastUndoable = revisions.find((r) => r.undoable && !r.undone && r.source !== 'undo');

  const renderCtx: RenderContext = useMemo(
    () => ({
      doc,
      page,
      mode: 'preview',
      assetUrl: (ref: AssetRef) =>
        `/api/v1/orgs/${props.orgId}/assets/${ref.assetId}/file${ref.version ? `?v=${ref.version}` : ''}`,
      pageHref: (id: string) => `#page:${id}`,
      isIllustrative: (ref: AssetRef) => props.illustrativeAssetIds.includes(ref.assetId),
    }),
    [doc, page, props.orgId, props.illustrativeAssetIds],
  );

  function onPreviewClick(e: MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    const link = target.closest('a');
    if (link) {
      e.preventDefault();
      const href = link.getAttribute('href') ?? '';
      if (href.startsWith('#page:')) {
        setPageId(href.slice(6));
        setSectionId(null);
      }
      return;
    }
    const sec = target.closest('section[id]');
    if (sec) setSectionId(sec.id);
  }

  const selected = sectionId ? page.sections.find((s) => s.id === sectionId) : undefined;
  const aiTargets: AiTarget[] = [
    { ref: null, label: 'サイト全体（AIが対象を判断）' },
    { ref: `page:${page.id}`, label: `このページ「${page.title}」` },
    ...(selected
      ? [{ ref: `section:${selected.id}`, label: `選択中「${sectionLabel(selected)}」` }]
      : []),
  ];

  const pageOps = {
    add: async (f: FormData) => {
      const title = String(f.get('title') ?? '').trim();
      const slug = String(f.get('slug') ?? '').trim();
      const kind = String(f.get('kind') ?? 'custom') as Page['kind'];
      const p = createPage({ title, slug, kind });
      const ok = await commit(
        [
          { op: 'add_page', page: p },
          {
            op: 'set_navigation',
            items: [...doc.navigation.items, { id: newId('nav'), label: title, pageId: p.id }],
          },
        ],
        `ページ「${title}」を追加`,
      );
      if (ok) setPageId(p.id);
    },
    move: (p: Page, dir: -1 | 1) =>
      commit([{ op: 'move_page', pageId: p.id, toIndex: doc.pages.indexOf(p) + dir }]),
    remove: async (p: Page) => {
      if (!confirm(`ページ「${p.title}」を削除しますか？（履歴から戻せます）`)) return;
      const ok = await commit([
        { op: 'set_navigation', items: doc.navigation.items.filter((n) => n.pageId !== p.id) },
        { op: 'remove_page', pageId: p.id },
      ]);
      if (ok) setPageId(doc.pages[0]!.id);
    },
  };

  return (
    <div className="studio">
      <div className="studio__bar">
        <strong>{props.initial.site.name}</strong>
        <span className="adm-badge" aria-live="polite">
          版 {head.number}
        </span>
        {busy && <span className="adm-muted">保存中…</span>}
        <button
          className="adm-btn adm-btn--small"
          disabled={readOnly || busy || !lastUndoable}
          onClick={() => lastUndoable && revisionAction(lastUndoable, 'undo')}
        >
          直前の変更を取り消す
        </button>
        <span className="adm-top__spacer" />
        <div role="group" aria-label="プレビューの端末" className="adm-row">
          <button
            className="adm-btn adm-btn--small"
            aria-pressed={device === 'desktop'}
            onClick={() => setDevice('desktop')}
          >
            PC
          </button>
          <button
            className="adm-btn adm-btn--small"
            aria-pressed={device === 'mobile'}
            onClick={() => setDevice('mobile')}
          >
            スマホ
          </button>
        </div>
        <a
          className="adm-btn adm-btn--small"
          href={`/preview/${props.orgSlug}/${props.siteId}${page.slug ? `/${page.slug}` : ''}`}
          target="_blank"
          rel="noopener"
        >
          全画面プレビュー
        </a>
        <Link
          className="adm-btn adm-btn--small"
          href={`/app/${props.orgSlug}/sites/${props.siteId}/facts`}
        >
          事業情報
        </Link>
        <Link
          className="adm-btn adm-btn--small"
          href={`/app/${props.orgSlug}/sites/${props.siteId}/forms`}
        >
          フォーム
        </Link>
        <Link
          className="adm-btn adm-btn--small"
          href={`/app/${props.orgSlug}/sites/${props.siteId}/insights`}
        >
          成果
        </Link>
        <Link
          className="adm-btn adm-btn--small"
          href={`/app/${props.orgSlug}/sites/${props.siteId}/extensions`}
        >
          拡張
        </Link>
        <Link
          className="adm-btn adm-btn--small"
          href={`/app/${props.orgSlug}/sites/${props.siteId}/publish`}
        >
          公開
        </Link>
        <Link className="adm-btn adm-btn--small" href={`/app/${props.orgSlug}/assets`}>
          素材
        </Link>
      </div>

      <aside className="studio__pane" aria-label="ページ・デザイン・履歴">
        <div role="tablist" className="adm-row" style={{ marginBottom: 12 }}>
          <button
            role="tab"
            aria-selected={tab === 'pages'}
            className="adm-btn adm-btn--small"
            onClick={() => setTab('pages')}
          >
            ページ
          </button>
          <button
            role="tab"
            aria-selected={tab === 'design'}
            className="adm-btn adm-btn--small"
            onClick={() => setTab('design')}
          >
            デザイン
          </button>
          <button
            role="tab"
            aria-selected={tab === 'history'}
            className="adm-btn adm-btn--small"
            onClick={() => setTab('history')}
          >
            履歴
          </button>
        </div>
        {tab === 'pages' ? (
          <div className="adm-stack">
            <ul className="adm-list studio__pages" aria-label="ページ一覧">
              {doc.pages.map((p, i) => (
                <li key={p.id} className="adm-stack" style={{ gap: 4 }}>
                  <button
                    className="adm-btn"
                    aria-current={p.id === page.id}
                    onClick={() => {
                      setPageId(p.id);
                      setSectionId(null);
                    }}
                  >
                    {p.title}
                    <span className="adm-muted">/{p.slug}</span>
                  </button>
                  {p.id === page.id && !readOnly && (
                    <div className="adm-row">
                      <button
                        className="adm-btn adm-btn--small"
                        disabled={i === 0 || busy}
                        onClick={() => pageOps.move(p, -1)}
                        aria-label={`${p.title}を上へ`}
                      >
                        ↑
                      </button>
                      <button
                        className="adm-btn adm-btn--small"
                        disabled={i === doc.pages.length - 1 || busy}
                        onClick={() => pageOps.move(p, 1)}
                        aria-label={`${p.title}を下へ`}
                      >
                        ↓
                      </button>
                      {p.slug !== '' && (
                        <button
                          className="adm-btn adm-btn--small adm-btn--danger"
                          disabled={busy}
                          onClick={() => pageOps.remove(p)}
                        >
                          削除
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {!readOnly && <PageSettings page={page} disabled={busy} commit={commit} />}
            {!readOnly && (
              <form
                className="adm-stack adm-card"
                style={{ padding: 12 }}
                aria-label="ページを追加"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  await pageOps.add(new FormData(form));
                  form.reset();
                }}
              >
                <strong>ページを追加</strong>
                <label className="adm-field">
                  <span>タイトル</span>
                  <input name="title" required maxLength={200} />
                </label>
                <label className="adm-field">
                  <span>URL</span>
                  <input
                    name="slug"
                    required
                    pattern="[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*)*"
                    placeholder="例：cases"
                  />
                </label>
                <label className="adm-field">
                  <span>種類</span>
                  <select name="kind" defaultValue="custom">
                    {Object.entries(PAGE_KINDS)
                      .filter(([k]) => k !== 'home')
                      .map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                  </select>
                </label>
                <button className="adm-btn adm-btn--primary" disabled={busy}>
                  追加
                </button>
              </form>
            )}
          </div>
        ) : tab === 'design' ? (
          readOnly ? (
            <p className="adm-muted">閲覧のみの権限ではデザインを変更できません。</p>
          ) : (
            <ThemeEditor
              key={`theme:${editorKey}`}
              orgId={props.orgId}
              orgSlug={props.orgSlug}
              doc={doc}
              commit={commit}
              disabled={busy}
              brandLocked={brandLocked}
              canManageBrand={!!props.canManageBrand}
              onBrandLock={async (locked) => {
                setError(null);
                try {
                  await apiFetch(`${base}/brand-lock`, { method: 'PUT', body: { locked } });
                  setBrandLocked(locked);
                  setEditorKey((k) => k + 1);
                  setNotice({
                    text: locked
                      ? 'ブランド（色・書体・ロゴ）を固定しました。AI や手動の編集でも変わりません'
                      : 'ブランドの固定を解除しました',
                    changes: [],
                  });
                } catch (e) {
                  setError(e instanceof ApiError ? e.message : '変更できませんでした');
                }
              }}
            />
          )
        ) : (
          <ol className="adm-list studio__history" aria-label="版の履歴" reversed>
            {revisions.map((r) => (
              <li key={r.id}>
                <div className="adm-row" style={{ justifyContent: 'space-between' }}>
                  <strong>版 {r.number}</strong>
                  <span className="adm-badge">{SOURCE_LABELS[r.source]}</span>
                </div>
                <div>{r.summary}</div>
                <div className="adm-muted">
                  {new Date(r.createdAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}
                </div>
                {r.undone && <span className="adm-badge adm-badge--warn">取り消し済み</span>}
                <div className="adm-row" style={{ marginTop: 4 }}>
                  <button
                    className="adm-btn adm-btn--small"
                    onClick={async () => {
                      if (detail?.id === r.id) return setDetail(null);
                      const d = await apiFetch<{ changes: Change[] }>(`${base}/revisions/${r.id}`);
                      setDetail({ id: r.id, changes: d.changes });
                    }}
                  >
                    差分
                  </button>
                  {!readOnly && r.undoable && !r.undone && (
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={busy}
                      onClick={() => revisionAction(r, 'undo')}
                    >
                      この変更を取り消す
                    </button>
                  )}
                  {!readOnly && r.id !== head.id && (
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={busy}
                      onClick={() =>
                        confirm(
                          `版 ${r.number} の内容に戻しますか？（新しい版として保存されます）`,
                        ) && revisionAction(r, 'restore')
                      }
                    >
                      この版に戻す
                    </button>
                  )}
                </div>
                {detail?.id === r.id && (
                  <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                    {detail.changes.length === 0 ? (
                      <li className="adm-muted">差分なし（最初の版）</li>
                    ) : (
                      detail.changes.map((c, i) => <li key={i}>{c.label}</li>)
                    )}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        )}
      </aside>

      <section className="studio__pane adm-stack" aria-label="セクションの編集">
        {!readOnly && (
          <AiPanel
            orgId={props.orgId}
            base={base}
            headRevisionId={head.id}
            suggestDraft={props.initial.revision.number <= 1}
            targets={aiTargets}
            disabled={busy}
            onApplied={onAiApplied}
            onUndo={undoById}
          />
        )}
        {props.initial.migratedFrom && (
          <div role="status" className="adm-alert adm-alert--warn">
            旧形式（v{props.initial.migratedFrom}
            ）のデータを現在の形式で読み込みました。次の保存で新しい形式になります。
          </div>
        )}
        {conflict && (
          <div role="alert" className="adm-alert adm-alert--warn adm-stack">
            <strong>{conflict.message}</strong>
            {conflict.overlapping.length > 0 && (
              <span>
                同じ箇所が変更されています（{conflict.overlapping.length}
                件）。再適用すると上書きします。
              </span>
            )}
            <div className="adm-row">
              <button className="adm-btn" onClick={reloadLatest} disabled={busy}>
                最新を読み込む（自分の変更を破棄）
              </button>
              <button
                className="adm-btn adm-btn--primary"
                onClick={() => commit(conflict.ops, conflict.summary, true)}
                disabled={busy}
              >
                自分の変更を最新に再適用
              </button>
            </div>
          </div>
        )}
        {error && (
          <div role="alert" className="adm-alert adm-alert--error">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="adm-alert adm-alert--ok">
            {notice.text}
            {notice.changes.length > 0 && (
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {notice.changes.slice(0, 5).map((c, i) => (
                  <li key={i}>{c.label}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <h2 className="adm-h2" style={{ margin: 0 }}>
          {page.title}
        </h2>
        {!readOnly && (
          <SceneEditor
            key={`scene:${page.id}:${editorKey}`}
            orgId={props.orgId}
            orgSlug={props.orgSlug}
            page={page}
            pages={doc.pages}
            commit={commit}
            disabled={busy}
          />
        )}
        <ol className="adm-list" aria-label="セクション一覧">
          {page.sections.map((s, i) => {
            const mobileTop = s.layout?.mobile?.order !== undefined && s.layout.mobile.order < 0;
            const mobileHidden = !!s.layout?.mobile?.hidden;
            return (
              <li key={s.id} className="studio__section" data-selected={s.id === sectionId}>
                <div className="adm-row" style={{ justifyContent: 'space-between' }}>
                  <button
                    className="adm-btn adm-btn--small"
                    onClick={() => setSectionId(s.id === sectionId ? null : s.id)}
                    aria-expanded={s.id === sectionId}
                  >
                    {sectionLabel(s)}
                  </button>
                  <div className="adm-row">
                    {mobileTop && <span className="adm-badge">スマホで先頭</span>}
                    {mobileHidden && <span className="adm-badge">スマホで非表示</span>}
                  </div>
                </div>
                {!readOnly && (
                  <div className="adm-row" style={{ marginTop: 6 }}>
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={i === 0 || busy}
                      onClick={() =>
                        commit([
                          { op: 'move_section', pageId: page.id, sectionId: s.id, toIndex: i - 1 },
                        ])
                      }
                      aria-label={`${sectionLabel(s)}を上へ`}
                    >
                      ↑
                    </button>
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={i === page.sections.length - 1 || busy}
                      onClick={() =>
                        commit([
                          { op: 'move_section', pageId: page.id, sectionId: s.id, toIndex: i + 1 },
                        ])
                      }
                      aria-label={`${sectionLabel(s)}を下へ`}
                    >
                      ↓
                    </button>
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={busy}
                      onClick={() =>
                        commit(
                          [
                            {
                              op: 'set_section_layout',
                              pageId: page.id,
                              sectionId: s.id,
                              device: 'mobile',
                              layout: mobileTop
                                ? { ...s.layout?.mobile, order: undefined }
                                : { ...s.layout?.mobile, order: -1 },
                            },
                          ],
                          mobileTop ? 'スマホでの並びを元に戻す' : 'スマホのみ先頭へ移動',
                        )
                      }
                    >
                      {mobileTop ? 'スマホの並びを戻す' : 'スマホのみ先頭へ'}
                    </button>
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={busy}
                      onClick={() =>
                        commit([
                          {
                            op: 'set_section_layout',
                            pageId: page.id,
                            sectionId: s.id,
                            device: 'mobile',
                            layout: { ...s.layout?.mobile, hidden: !mobileHidden },
                          },
                        ])
                      }
                    >
                      {mobileHidden ? 'スマホで表示' : 'スマホで隠す'}
                    </button>
                    <button
                      className="adm-btn adm-btn--small adm-btn--danger"
                      disabled={busy}
                      onClick={() =>
                        confirm(`${sectionLabel(s)}を削除しますか？`) &&
                        commit([{ op: 'remove_section', pageId: page.id, sectionId: s.id }])
                      }
                    >
                      削除
                    </button>
                  </div>
                )}
                {s.id === sectionId && !readOnly && (
                  <div style={{ marginTop: 12 }}>
                    <SectionEditor
                      key={`${s.id}:${editorKey}`}
                      extensions={props.extensions}
                      orgId={props.orgId}
                      orgSlug={props.orgSlug}
                      doc={doc}
                      page={page}
                      section={s}
                      commit={commit}
                      disabled={busy}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        {!readOnly && (
          <form
            className="adm-row"
            aria-label="セクションを追加"
            onSubmit={async (e) => {
              e.preventDefault();
              const type = new FormData(e.currentTarget).get(
                'type',
              ) as (typeof BASIC_SECTION_TYPES)[number];
              const s = createSection(type);
              if (
                await commit(
                  [{ op: 'add_section', pageId: page.id, section: s }],
                  `${SECTION_TYPE_LABELS[type]}を追加`,
                )
              )
                setSectionId(s.id);
            }}
          >
            <label className="adm-field">
              <span>セクションを追加</span>
              <select name="type" defaultValue="text">
                {BASIC_SECTION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {SECTION_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>
            <button className="adm-btn" disabled={busy} style={{ alignSelf: 'end' }}>
              追加
            </button>
          </form>
        )}
        {!readOnly && props.extensions.length > 0 && (
          <form
            className="adm-row"
            aria-label="拡張のブロックを追加"
            onSubmit={async (e) => {
              e.preventDefault();
              const [extId, blockId] = String(
                new FormData(e.currentTarget).get('block') ?? '',
              ).split('#');
              const ext = props.extensions.find((x) => x.extensionId === extId);
              const block = ext?.blocks.find((b) => b.id === blockId);
              if (!ext || !block) return;
              const settings: Record<string, string | number | boolean> = {};
              for (const f of block.settings)
                if (f.default !== undefined) settings[f.key] = f.default;
              const s = createExtensionBlockSection({
                extensionId: ext.extensionId,
                blockId: block.id,
                name: block.name,
                settings,
              });
              if (
                await commit(
                  [{ op: 'add_section', pageId: page.id, section: s }],
                  `拡張のブロック「${block.name}」を追加`,
                )
              )
                setSectionId(s.id);
            }}
          >
            <label className="adm-field">
              <span>拡張のブロックを追加</span>
              <select name="block">
                {props.extensions.flatMap((x) =>
                  x.blocks.map((b) => (
                    <option key={`${x.extensionId}#${b.id}`} value={`${x.extensionId}#${b.id}`}>
                      {x.name}：{b.name}
                      {x.effective !== 'active'
                        ? `（${x.effective === 'suspended' ? '停止中' : '無効'}）`
                        : ''}
                    </option>
                  )),
                )}
              </select>
            </label>
            <button className="adm-btn" disabled={busy} style={{ alignSelf: 'end' }}>
              追加
            </button>
          </form>
        )}
      </section>

      <section className="studio__preview" aria-label="プレビュー">
        <div className="studio__bar" style={{ gridColumn: 'auto' }}>
          <span className="adm-muted">
            プレビュー（{device === 'mobile' ? 'スマホ 幅390px' : 'PC 幅1280px'}
            {scale < 1 ? `・${Math.round(scale * 100)}%に縮小` : ''}）—
            セクションをクリックすると編集できます
          </span>
        </div>
        <div className="studio__preview-frame" ref={frameRef}>
          <div
            className="studio__preview-scaler"
            style={{ width: designWidth * scale, height: canvas.height * scale || undefined }}
          >
            <div
              ref={canvasRef}
              className="studio__preview-canvas"
              style={{ width: designWidth, transform: `scale(${scale})` }}
              onClick={onPreviewClick}
              data-testid="preview"
              data-device={device}
              data-scale={scale.toFixed(3)}
            >
              <SitePage ctx={renderCtx} />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
