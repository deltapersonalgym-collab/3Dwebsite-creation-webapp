'use client';

import {
  applyOps,
  BASIC_SECTION_TYPES,
  createExtensionBlockSection,
  defaultLang,
  localizeDocument,
  siteLangs,
  createPage,
  createSection,
  newId,
  type AssetRef,
  type EditOp,
  type Page,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import { apiFetch, ApiError } from '@/lib/api-client';
import { PRODUCT_NAME, SYMBOL_SRC } from '@/lib/brand';
import type { RenderContext } from '@/site-renderer/types';
import { AiPanel, type AiRun } from './AiPanel';
import { PageSettings } from './PageSettings';
import { SceneEditor } from './SceneEditor';
import { SectionEditor } from './SectionEditor';
import { ThemeEditor } from './ThemeEditor';
import { Canvas, type CanvasApi } from './studio/Canvas';
import { History } from './studio/History';
import { Layers } from './studio/Layers';
import {
  allowedPathsFor,
  findSection,
  scopeFor,
  textFieldsOf,
  type Device,
  type Selection,
} from './studio/model';
import { Languages } from './studio/Languages';
import { PART_ACTIVE, PartAi, type PartRun } from './studio/PartAi';
import { routeEdit } from './studio/translate';
import { useEditor } from './studio/useEditor';
import type { DraftPayload, EditResponse, StudioExtension } from './studio-types';
import './studio/studio.css';

type RightTab = 'settings' | 'ai' | 'design' | 'history' | 'languages';
const NATIVE: Record<SiteLang, string> = { ja: '日本語', en: 'English', ko: '한국어' };

const newRequestId = () => `req_${crypto.randomUUID()}`;

/**
 * 制作スタジオ。中央の実寸比のキャンバスに最大の面積を割き、左に構成（ページ・レイヤー）、右に選んだものの設定を置く。
 * 細かい修正はキャンバスで直接（AI の通信なし）、大きな意図は選んだ部品だけを AI に頼む。
 * 手動の編集と AI の提案は同じ編集操作・版の履歴・保存の経路を通る。
 */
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
  const t = useT();
  const fmt = useFormat();
  const labels = useLabels();
  const uiLocale = useLocale();
  const base = `/api/v1/orgs/${props.orgId}/sites/${props.siteId}`;
  const ed = useEditor({
    base,
    initial: props.initial,
    messages: {
      saved: t('studio.save.savedNotice'),
      rebased: t('studio.save.rebased'),
      noChange: t('studio.save.noChange'),
      saveFailed: t('studio.save.failed'),
      invalid: t('studio.save.invalid'),
      undone: (n) => t('studio.save.undone', { number: n }),
      restored: (n) => t('studio.save.restored', { number: n }),
      reloaded: (n) => t('studio.save.reloaded', { number: n }),
      undoFailed: t('studio.save.undoForce'),
      nothingToUndo: t('studio.save.nothingToUndo'),
    },
  });
  const { doc: baseDoc, head } = ed;
  const readOnly = !props.canEdit;
  // 編集中の言語（管理画面の表示言語とは別）。既定の言語なら原文、ほかは訳を当てた文書を描いて編集する
  const defLang = defaultLang(baseDoc);
  const [editLangState, setEditLang] = useState<SiteLang>(defLang);
  const langs = siteLangs(baseDoc);
  const editLang: SiteLang = langs.includes(editLangState) ? editLangState : defLang;
  const translating = editLang !== defLang;
  const [sceneScope, setSceneScope] = useState<'all' | 'lang'>('all');
  const doc = useMemo(() => localizeDocument(baseDoc, editLang), [baseDoc, editLang]);
  const [pageId, setPageId] = useState(props.initial.document.pages[0]!.id);
  const [selection, setSelection] = useState<Selection>(null);
  const [device, setDevice] = useState<Device>('desktop');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [narrow, setNarrow] = useState(false);
  const [rightTab, setRightTab] = useState<RightTab>(
    props.initial.revision.number <= 1 && props.canEdit ? 'ai' : 'settings',
  );
  const [brandLocked, setBrandLocked] = useState(!!props.brandLocked);
  const canvasApi = useRef<CanvasApi>(null);

  const page = doc.pages.find((p) => p.id === pageId) ?? doc.pages[0]!;

  // 狭い画面では左右の欄は同時に開かない（後から開いた方を残す。重なって下の欄を操作できなくなるため）
  const prevPanels = useRef({ left: leftOpen, right: rightOpen });
  useEffect(() => {
    const p = prevPanels.current;
    if (narrow && leftOpen && rightOpen) {
      if (!p.left) setRightOpen(false);
      else setLeftOpen(false);
    }
    prevPanels.current = { left: leftOpen, right: rightOpen };
  }, [leftOpen, rightOpen, narrow]);

  // 狭い画面で保存が競合したら、キャンバスの上の知らせ（再適用・最新の読み込み）が隠れないよう欄を閉じる
  useEffect(() => {
    if (ed.conflict && narrow) {
      setLeftOpen(false);
      setRightOpen(false);
    }
  }, [ed.conflict, narrow]);

  // 部品を選んだら右の欄は「設定」（選んだ部品の編集）に切り替える
  useEffect(() => {
    if (selection) setRightTab('settings');
  }, [selection]);

  // 狭い画面（スマホで管理画面を開いた場合）：スマホのプレビューから始め、左右の欄は必要なときだけ開く
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const apply = () => {
      setNarrow(mq.matches);
      if (mq.matches) {
        setLeftOpen(false);
        setRightOpen(false);
      }
    };
    apply();
    if (mq.matches) setDevice('mobile');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  // 選んだ部品が消えたら選択を外す（取り消し・AIの適用・他の人の編集）
  useEffect(() => {
    if (!selection || selection.kind === 'page' || selection.kind === 'scene') {
      if (selection?.kind === 'scene' && !page.scene) setSelection(null);
      return;
    }
    if (!page.sections.some((s) => s.id === selection.sectionId)) setSelection(null);
  }, [page, selection]);

  // ------------------------------------------------------------------
  // 部品単位の AI
  // ------------------------------------------------------------------
  const [partRun, setPartRun] = useState<PartRun | null>(null);
  const [partSending, setPartSending] = useState(false);
  const [partError, setPartError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const partActive = !!partRun && PART_ACTIVE.has(partRun.status);

  useEffect(() => {
    if (!partRun || !PART_ACTIVE.has(partRun.status)) return;
    const timer = setTimeout(async () => {
      try {
        const r = await apiFetch<{ run: PartRun }>(`${base}/ai/runs/${partRun.id}`);
        setPartRun(r.run);
      } catch {
        setPartRun({ ...partRun });
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [partRun, base]);

  const proposal =
    partRun?.status === 'succeeded' && partRun.proposal && !partRun.decision
      ? partRun.proposal
      : null;
  const previewDoc = useMemo<SiteDocument | null>(() => {
    if (!previewing || !proposal) return null;
    try {
      return localizeDocument(applyOps(baseDoc, proposal.ops).document, editLang);
    } catch {
      return null;
    }
  }, [previewing, proposal, baseDoc, editLang]);
  useEffect(() => {
    if (!proposal) setPreviewing(false);
  }, [proposal]);

  const sendPart = async (instruction: string) => {
    const scope = scopeFor(selection, page.id);
    if (!scope) return;
    setPartSending(true);
    setPartError(null);
    await ed.flush();
    try {
      const r = await apiFetch<{ run: PartRun }>(`${base}/ai/runs`, {
        body: {
          kind: 'edit',
          mode: 'propose',
          instruction,
          scope,
          allowedPaths: allowedPathsFor(selection),
          requestId: newRequestId(),
          baseRevisionId: ed.head.id,
          responseLocale: uiLocale,
          contentLocale: editLang,
        },
      });
      setPartRun(r.run);
    } catch (e) {
      setPartError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
    } finally {
      setPartSending(false);
    }
  };

  const applyPart = async () => {
    if (!partRun) return;
    await ed.flush();
    try {
      const r = await apiFetch<EditResponse>(`${base}/ai/runs/${partRun.id}/apply`, { body: {} });
      ed.adopt(r, t('studio.ai.appliedNotice'));
      setPartRun({ ...partRun, decision: 'applied' });
      setPreviewing(false);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ai_stale')
        setPartRun({ ...partRun, decision: 'stale' });
      setPartError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
      setPreviewing(false);
    }
  };

  const discardPart = async () => {
    if (!partRun) return;
    try {
      const r = await apiFetch<{ run: PartRun }>(`${base}/ai/runs/${partRun.id}/discard`, {
        body: {},
      });
      setPartRun(r.run);
      setPreviewing(false);
    } catch (e) {
      setPartError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
    }
  };

  const cancelPart = async () => {
    if (!partRun) return;
    const r = await apiFetch<{ run: PartRun }>(`${base}/ai/runs/${partRun.id}/cancel`, {
      body: {},
    }).catch(() => null);
    if (r) setPartRun(r.run);
  };

  const askAi = useCallback(() => {
    setRightOpen(true);
    setRightTab('settings');
    requestAnimationFrame(() =>
      document.querySelector<HTMLTextAreaElement>('.vx-partai textarea')?.focus(),
    );
  }, []);

  // ------------------------------------------------------------------
  // 操作
  // ------------------------------------------------------------------
  /**
   * 編集の行き先を決めて保存する。翻訳版では文字の変更はその言語の訳、構造の変更は全言語（原文の文書）、
   * 3Dの設定は「この言語のみ」を選んでいればその言語の上書きになる。
   */
  const commit = useCallback(
    async (ops: EditOp[], summary?: string): Promise<boolean> => {
      const r = routeEdit(baseDoc, editLang, ops, sceneScope);
      if (r.kind === 'mixed') {
        ed.notify({ kind: 'error', text: t('studio.lang.mixed') });
        return false;
      }
      if (r.kind === 'invalid') {
        ed.notify({ kind: 'error', text: t('studio.lang.invalid') });
        return false;
      }
      const ok = await ed.commit(r.ops, summary);
      if (ok && translating && r.kind === 'base')
        ed.notify({ kind: 'ok', text: t('studio.lang.sharedNotice') });
      return ok;
    },
    [baseDoc, editLang, sceneScope, ed, t, translating],
  );
  const moveSection = useCallback(
    (sectionId: string, dir: -1 | 1) => {
      const i = page.sections.findIndex((s) => s.id === sectionId);
      const to = i + dir;
      if (i < 0 || to < 0 || to >= page.sections.length) return;
      void commit(
        [{ op: 'move_section', pageId: page.id, sectionId, toIndex: to }],
        t('studio.summary.move'),
      );
    },
    [page, commit, t],
  );
  const removeSection = (sectionId: string) => {
    const s = page.sections.find((x) => x.id === sectionId);
    if (!s || !confirm(t('studio.confirm.removeSection', { name: labels.section(s) }))) return;
    setSelection(null);
    void commit([{ op: 'remove_section', pageId: page.id, sectionId }]);
  };
  const toggleMobileTop = (sectionId: string) => {
    const s = page.sections.find((x) => x.id === sectionId)!;
    const top = s.layout?.mobile?.order !== undefined && s.layout.mobile.order < 0;
    void commit(
      [
        {
          op: 'set_section_layout',
          pageId: page.id,
          sectionId,
          device: 'mobile',
          layout: top
            ? { ...s.layout?.mobile, order: undefined }
            : { ...s.layout?.mobile, order: -1 },
        },
      ],
      top ? t('studio.summary.mobileTopUndo') : t('studio.summary.mobileTop'),
    );
  };
  const toggleMobileHidden = (sectionId: string) => {
    const s = page.sections.find((x) => x.id === sectionId)!;
    void commit([
      {
        op: 'set_section_layout',
        pageId: page.id,
        sectionId,
        device: 'mobile',
        layout: { ...s.layout?.mobile, hidden: !s.layout?.mobile?.hidden },
      },
    ]);
  };
  const movePage = (id: string, dir: -1 | 1) => {
    const i = doc.pages.findIndex((p) => p.id === id);
    void commit([{ op: 'move_page', pageId: id, toIndex: i + dir }]);
  };
  const removePage = async (id: string) => {
    const p = doc.pages.find((x) => x.id === id)!;
    if (!confirm(t('studio.confirm.removePage', { name: p.title }))) return;
    const ok = await commit([
      { op: 'set_navigation', items: doc.navigation.items.filter((n) => n.pageId !== p.id) },
      { op: 'remove_page', pageId: p.id },
    ]);
    if (ok) setPageId(doc.pages[0]!.id);
  };
  const addPage = async (f: FormData) => {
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
      t('studio.summary.addPage', { name: title }),
    );
    if (ok) setPageId(p.id);
  };

  // キーボード：取り消し・やり直し・選択の解除・文字の書き換え・並べ替え
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable]')) return;
      // 重ね要素のつまみ：矢印キーは重ね要素の移動・幅に使う
      if (el.closest('.vx-ovmove') && e.key.startsWith('Arrow')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (readOnly) return;
        void (e.shiftKey ? ed.redo() : ed.undo());
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        if (!readOnly) void ed.redo();
      } else if (e.key === 'Escape' && selection) {
        setSelection(
          selection.kind === 'element' ? { kind: 'section', sectionId: selection.sectionId } : null,
        );
      } else if (
        e.key === 'Enter' &&
        selection?.kind === 'element' &&
        el.closest('.vx-canvas, body')
      ) {
        if (el.tagName === 'BUTTON' || el.tagName === 'A') return;
        e.preventDefault();
        canvasApi.current?.editSelected();
      } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !readOnly) {
        if (selection?.kind === 'section' || selection?.kind === 'element') {
          e.preventDefault();
          moveSection(selection.sectionId, e.key === 'ArrowUp' ? -1 : 1);
        }
      } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !readOnly) {
        e.preventDefault();
        canvasApi.current?.swapSelectedCta();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ed, selection, readOnly, moveSection]);

  const renderDoc = previewDoc ?? doc;
  const renderPage = renderDoc.pages.find((p) => p.id === page.id) ?? page;
  const renderCtx: RenderContext = useMemo(
    () => ({
      doc: renderDoc,
      page: renderPage,
      mode: 'preview',
      assetUrl: (ref: AssetRef) =>
        `/api/v1/orgs/${props.orgId}/assets/${ref.assetId}/file${ref.version ? `?v=${ref.version}` : ''}`,
      pageHref: (id: string) => `#page:${id}`,
      isIllustrative: (ref: AssetRef) => props.illustrativeAssetIds.includes(ref.assetId),
      // キャンバスの決まり文言（3Dの「イメージ」表示など）は編集中の言語で出す
      lang: editLang,
    }),
    [renderDoc, renderPage, props.orgId, props.illustrativeAssetIds, editLang],
  );

  /** 選んだものの名前（AI の対象・ツールバー） */
  const selected =
    selection && (selection.kind === 'section' || selection.kind === 'element')
      ? findSection(doc, selection.sectionId)?.section
      : undefined;
  const selectedField =
    selection?.kind === 'element' && selected
      ? textFieldsOf(selected).find(
          (f) => f.path === selection.path || f.path === `${selection.path}.label`,
        )
      : undefined;
  const isCta =
    selection?.kind === 'element' &&
    /\.(primaryCta|secondaryCta|primary|secondary)$/.test(selection.path);
  const targetLabel =
    selection?.kind === 'scene'
      ? t('studio.scene.label')
      : selectedField
        ? `${selected ? labels.section(selected) : ''} › ${t(selectedField.label)}`
        : selected
          ? labels.section(selected)
          : page.title;
  const allowedLabel =
    selection?.kind === 'scene'
      ? t('studio.ai.allowed.scene')
      : selection?.kind === 'element'
        ? t('studio.ai.allowed.field', { field: selectedField ? t(selectedField.label) : '' })
        : t('studio.ai.allowed.section');
  const runIsForSelection =
    !!partRun && JSON.stringify(partRun.scope) === JSON.stringify(scopeFor(selection, page.id));

  const saveLabel =
    ed.saveState === 'saving'
      ? t('studio.save.saving')
      : ed.saveState === 'error'
        ? t('studio.save.error')
        : ed.saveState === 'conflict'
          ? t('studio.save.conflict')
          : ed.savedAt
            ? t('studio.save.savedAt', { when: fmt.relative(ed.savedAt) })
            : t('studio.save.saved');

  const onAiApplied = useCallback(
    async (run: AiRun) => {
      const d = await apiFetch<DraftPayload>(base);
      ed.adopt(
        {
          revision: d.revision,
          document: d.document,
          changed: true,
          changes: (run.changes ?? []).map((c) => ({
            ...c,
            kind: 'modified',
          })) as EditResponse['changes'],
        },
        t('studio.ai.siteAppliedNotice', { number: d.revision.number }),
      );
      if (!d.document.pages.some((p) => p.id === pageId)) setPageId(d.document.pages[0]!.id);
    },
    [base, ed, pageId, t],
  );

  return (
    <div
      className="studio vx-studio"
      data-left={leftOpen ? 'open' : 'closed'}
      data-right={rightOpen ? 'open' : 'closed'}
      data-narrow={narrow ? 'true' : 'false'}
    >
      {/* 上部：保存の状態・取り消し・端末・プレビュー・公開 */}
      <header className="studio__bar vx-topbar">
        <Link
          href={`/app/${props.orgSlug}`}
          className="vx-topbar__home"
          title={t('studio.bar.backToSites')}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={SYMBOL_SRC} alt={PRODUCT_NAME} width={22} height={22} />
        </Link>
        <div className="vx-topbar__site">
          <strong title={props.initial.site.name}>{props.initial.site.name}</strong>
          <span className="adm-badge" aria-live="polite">
            {t('studio.history.version', { number: head.number })}
          </span>
        </div>
        <span className="vx-save" data-state={ed.saveState} data-testid="save-state" role="status">
          <Icon
            name={
              ed.saveState === 'saved' ? 'check' : ed.saveState === 'saving' ? 'history' : 'alert'
            }
            size={15}
          />
          {saveLabel}
        </span>
        <div className="vx-topbar__group" role="group" aria-label={t('studio.bar.history')}>
          <button
            type="button"
            className="adm-btn adm-btn--ghost adm-btn--icon"
            disabled={readOnly || !ed.canUndo}
            onClick={() => void ed.undo()}
            aria-label={t('studio.bar.undo')}
            title={t('studio.bar.undoHint')}
          >
            <Icon name="undo" />
          </button>
          <button
            type="button"
            className="adm-btn adm-btn--ghost adm-btn--icon"
            disabled={readOnly || !ed.canRedo}
            onClick={() => void ed.redo()}
            aria-label={t('studio.bar.redo')}
            title={t('studio.bar.redoHint')}
          >
            <Icon name="redo" />
          </button>
        </div>
        <span className="adm-top__spacer" />
        <div role="group" aria-label={t('studio.bar.device')} className="vx-seg">
          <button
            type="button"
            aria-pressed={device === 'desktop'}
            onClick={() => setDevice('desktop')}
            title={t('studio.bar.desktopHint')}
          >
            <Icon name="desktop" size={16} />
            <span>PC</span>
          </button>
          <button
            type="button"
            aria-pressed={device === 'mobile'}
            onClick={() => setDevice('mobile')}
            title={t('studio.bar.mobileHint')}
          >
            <Icon name="mobile" size={16} />
            <span>{t('studio.bar.mobile')}</span>
          </button>
        </div>
        <label className="vx-editlang" title={t('studio.lang.editingHint')}>
          <Icon name="globe" size={15} />
          <span className="vx-visually-hidden">{t('studio.lang.editing')}</span>
          <select
            value={editLang}
            data-testid="edit-lang"
            aria-label={t('studio.lang.editing')}
            onChange={(e) => {
              if (e.target.value === '__add') {
                setRightOpen(true);
                setRightTab('languages');
                return;
              }
              setEditLang(e.target.value as SiteLang);
            }}
          >
            {langs.map((l) => (
              <option key={l} value={l} lang={l}>
                {NATIVE[l]}
                {l === defLang ? ` · ${t('studio.lang.default')}` : ''}
              </option>
            ))}
            {!readOnly && langs.length < 3 && (
              <option value="__add">{t('studio.lang.addLanguage')}</option>
            )}
          </select>
        </label>
        <span className="adm-top__spacer" />
        <div className="vx-topbar__group">
          <button
            type="button"
            className="adm-btn adm-btn--ghost adm-btn--icon"
            aria-pressed={leftOpen}
            onClick={() => setLeftOpen((o) => !o)}
            aria-label={t('studio.bar.toggleLeft')}
            title={t('studio.bar.toggleLeft')}
          >
            <Icon name="panelLeft" />
          </button>
          <button
            type="button"
            className="adm-btn adm-btn--ghost adm-btn--icon"
            aria-pressed={rightOpen}
            onClick={() => setRightOpen((o) => !o)}
            aria-label={t('studio.bar.toggleRight')}
            title={t('studio.bar.toggleRight')}
          >
            <Icon name="panelRight" />
          </button>
        </div>
        <details className="vx-menu">
          <summary className="adm-btn adm-btn--ghost adm-btn--small">
            {t('common.more')}
            <Icon name="chevronDown" size={14} />
          </summary>
          <div className="vx-menu__list" role="menu">
            {(
              [
                ['facts', 'studio.bar.facts'],
                ['forms', 'studio.bar.forms'],
                ['insights', 'studio.bar.insights'],
                ['extensions', 'studio.bar.extensions'],
              ] as const
            ).map(([seg, key]) => (
              <Link
                key={seg}
                role="menuitem"
                href={`/app/${props.orgSlug}/sites/${props.siteId}/${seg}`}
              >
                {t(key)}
              </Link>
            ))}
            <Link role="menuitem" href={`/app/${props.orgSlug}/assets`}>
              {t('studio.bar.assets')}
            </Link>
            <div className="vx-menu__lang">
              <LanguageSwitcher />
            </div>
          </div>
        </details>
        <a
          className="adm-btn adm-btn--small"
          href={`/preview/${props.orgSlug}/${props.siteId}${page.slug ? `/${page.slug}` : ''}${translating ? `?lang=${editLang}` : ''}`}
          target="_blank"
          rel="noopener"
          aria-label={t('studio.bar.preview')}
        >
          <Icon name="eye" size={16} />
          <span className="vx-hide-narrow">{t('studio.bar.previewShort')}</span>
        </a>
        <Link
          className="adm-btn adm-btn--primary adm-btn--small"
          href={`/app/${props.orgSlug}/sites/${props.siteId}/publish`}
          aria-label={t('studio.bar.publish')}
        >
          <Icon name="publish" size={16} />
          <span className="vx-hide-narrow">{t('studio.bar.publish')}</span>
        </Link>
      </header>

      {/* 左：構成（ページ・レイヤー） */}
      <aside
        className="vx-panel vx-panel--left studio__pane"
        aria-label={t('studio.panel.left')}
        hidden={!leftOpen}
      >
        {narrow && (
          <button
            type="button"
            className="vx-panel__close adm-btn adm-btn--ghost adm-btn--icon"
            onClick={() => setLeftOpen(false)}
            aria-label={t('common.close')}
          >
            <Icon name="close" />
          </button>
        )}
        <Layers
          doc={doc}
          page={page}
          selection={selection}
          onSelect={(s) => {
            setSelection(s);
            if (narrow) setLeftOpen(false);
          }}
          onSelectPage={(id) => {
            setPageId(id);
            setSelection(null);
          }}
          onMoveSection={moveSection}
          onToggleMobileTop={toggleMobileTop}
          onToggleMobileHidden={toggleMobileHidden}
          onRemoveSection={removeSection}
          onMovePage={movePage}
          onRemovePage={(id) => void removePage(id)}
          readOnly={readOnly}
          busy={false}
        />
        {!readOnly && (
          <div className="vx-panel__section">
            <form
              className="adm-row vx-addsection"
              aria-label={t('studio.add.section')}
              onSubmit={async (e) => {
                e.preventDefault();
                const type = new FormData(e.currentTarget).get(
                  'type',
                ) as (typeof BASIC_SECTION_TYPES)[number];
                const s = createSection(type);
                const at =
                  selection && 'sectionId' in selection
                    ? page.sections.findIndex((x) => x.id === selection.sectionId) + 1
                    : undefined;
                if (
                  await commit(
                    [{ op: 'add_section', pageId: page.id, section: s, index: at }],
                    t('studio.summary.addSection', { name: t(`studio.section.${type}`) }),
                  )
                )
                  setSelection({ kind: 'section', sectionId: s.id });
              }}
            >
              <label className="adm-field">
                <span>{t('studio.add.section')}</span>
                <select name="type" defaultValue="text">
                  {BASIC_SECTION_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {t(`studio.section.${type}`)}
                    </option>
                  ))}
                </select>
              </label>
              <button className="adm-btn" style={{ alignSelf: 'end' }}>
                {t('common.add')}
              </button>
            </form>
            {props.extensions.length > 0 && (
              <ExtensionAdd
                extensions={props.extensions}
                onAdd={async (s, name) => {
                  if (
                    await commit(
                      [{ op: 'add_section', pageId: page.id, section: s }],
                      t('studio.summary.addExtension', { name }),
                    )
                  )
                    setSelection({ kind: 'section', sectionId: s.id });
                }}
              />
            )}
            <form
              className="adm-stack vx-addpage"
              aria-label={t('studio.add.page')}
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                await addPage(new FormData(form));
                form.reset();
              }}
            >
              <strong>{t('studio.add.page')}</strong>
              <label className="adm-field">
                <span>{t('studio.add.pageTitle')}</span>
                <input name="title" required maxLength={200} />
              </label>
              <label className="adm-field">
                <span>URL</span>
                <input
                  name="slug"
                  required
                  pattern="[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*)*"
                  placeholder={t('studio.add.slugPlaceholder')}
                />
              </label>
              <label className="adm-field">
                <span>{t('studio.add.kind')}</span>
                <select name="kind" defaultValue="custom">
                  {(['product', 'service', 'case', 'about', 'contact', 'custom'] as const).map(
                    (k) => (
                      <option key={k} value={k}>
                        {t(`studio.pageKind.${k}`)}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <button className="adm-btn">{t('common.add')}</button>
            </form>
          </div>
        )}
      </aside>

      {/* 中央：キャンバス */}
      <section className="vx-stage studio__preview" aria-label={t('studio.panel.canvas')}>
        {props.initial.migratedFrom && (
          <div role="status" className="adm-alert adm-alert--warn vx-stage__note">
            {t('studio.migrated', { version: props.initial.migratedFrom })}
          </div>
        )}
        {readOnly && (
          <div role="status" className="adm-alert adm-alert--warn vx-stage__note">
            {t('studio.readOnly')}
          </div>
        )}
        {ed.conflict && (
          <div role="alert" className="adm-alert adm-alert--warn adm-stack vx-stage__note">
            <strong>{ed.conflict.message}</strong>
            {ed.conflict.overlapping.length > 0 && (
              <span>{t('studio.conflict.overlap', { count: ed.conflict.overlapping.length })}</span>
            )}
            <div className="adm-row">
              <button type="button" className="adm-btn" onClick={() => void ed.reloadLatest()}>
                {t('studio.conflict.reload')}
              </button>
              <button
                type="button"
                className="adm-btn adm-btn--primary"
                onClick={() => void ed.rebase()}
              >
                {t('studio.conflict.rebase')}
              </button>
            </div>
          </div>
        )}
        {translating && (
          <div
            role="status"
            className="vx-stage__lang"
            data-testid="translation-banner"
            lang={editLang}
          >
            <Icon name="globe" size={15} />
            {t('studio.lang.translationBanner', { lang: NATIVE[editLang] })}
          </div>
        )}
        {previewing && (
          <div role="status" className="vx-stage__banner" data-testid="proposal-banner">
            <Icon name="spark" size={15} />
            {t('studio.ai.previewBanner')}
          </div>
        )}
        <Canvas
          ref={canvasApi}
          doc={renderDoc}
          page={renderPage}
          device={device}
          renderCtx={renderCtx}
          selection={selection}
          onSelect={setSelection}
          readOnly={readOnly}
          previewing={!!previewDoc}
          commit={commit}
          onAskAi={askAi}
          onNavigatePage={(id) => {
            setPageId(id);
            setSelection(null);
          }}
          onRemoveSection={removeSection}
          onMoveSection={moveSection}
        />
        <p className="vx-stage__hint adm-muted">
          {readOnly
            ? t('studio.hint.readOnly')
            : t('studio.hint.canvas', {
                device: device === 'mobile' ? t('studio.bar.mobile') : 'PC',
              })}
        </p>
      </section>

      {/* 右：選んだものの設定・AI・デザイン・履歴 */}
      <aside
        className="vx-panel vx-panel--right studio__pane"
        aria-label={t('studio.panel.right')}
        hidden={!rightOpen}
      >
        {narrow && (
          <button
            type="button"
            className="vx-panel__close adm-btn adm-btn--ghost adm-btn--icon"
            onClick={() => setRightOpen(false)}
            aria-label={t('common.close')}
          >
            <Icon name="close" />
          </button>
        )}
        <div role="tablist" className="vx-tabs" aria-label={t('studio.panel.right')}>
          {(
            [
              ['settings', 'studio.tab.settings'],
              ['ai', 'studio.tab.ai'],
              ['design', 'studio.tab.design'],
              ['languages', 'studio.tab.languages'],
              ['history', 'studio.tab.history'],
            ] as const
          ).map(([k, key]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={rightTab === k}
              onClick={() => setRightTab(k)}
            >
              {t(key)}
              {k === 'settings' && (partActive || proposal) && (
                <span className="vx-dot" aria-hidden="true" />
              )}
            </button>
          ))}
        </div>
        <div className="vx-panel__body">
          {rightTab === 'settings' && (
            <div className="adm-stack">
              <h2 className="vx-inspector__title">
                {selection ? targetLabel : t('studio.inspector.pageTitle', { name: page.title })}
              </h2>
              {!readOnly && selection && selection.kind !== 'page' && (
                <PartAi
                  selection={selection}
                  targetLabel={targetLabel}
                  allowedLabel={allowedLabel}
                  isCta={isCta}
                  run={partRun}
                  runIsForSelection={runIsForSelection}
                  sending={partSending}
                  error={partError}
                  previewing={previewing}
                  disabled={readOnly}
                  onSend={(v) => void sendPart(v)}
                  onCancel={() => void cancelPart()}
                  onApply={() => void applyPart()}
                  onDiscard={() => void discardPart()}
                  onTogglePreview={() => setPreviewing((p) => !p)}
                />
              )}
              {!readOnly && partRun && !runIsForSelection && (partActive || proposal) && (
                <p className="adm-muted" role="status">
                  {t('studio.ai.otherPart')}
                </p>
              )}
              {readOnly ? (
                <p className="adm-muted">{t('studio.readOnly')}</p>
              ) : selection?.kind === 'scene' ? (
                <>
                  {translating && page.scene && (
                    <fieldset className="vx-scope" data-testid="scene-scope">
                      <legend>{t('studio.lang.sceneScope')}</legend>
                      <label>
                        <input
                          type="radio"
                          name="scene-scope"
                          checked={sceneScope === 'all'}
                          onChange={() => setSceneScope('all')}
                        />
                        {t('studio.lang.sceneAll')}
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="scene-scope"
                          checked={sceneScope === 'lang'}
                          onChange={() => setSceneScope('lang')}
                        />
                        {t('studio.lang.sceneThis')}（{NATIVE[editLang]}）
                      </label>
                      {sceneScope === 'lang' && (
                        <p className="adm-muted">{t('studio.lang.sceneThisHint')}</p>
                      )}
                    </fieldset>
                  )}
                  <SceneEditor
                    key={`scene:${page.id}:${ed.version}:${JSON.stringify(page.scene ?? null).length}`}
                    orgId={props.orgId}
                    orgSlug={props.orgSlug}
                    page={page}
                    pages={doc.pages}
                    commit={commit}
                    disabled={false}
                    defaultOpen
                  />
                </>
              ) : selected ? (
                <SectionEditor
                  key={`${selected.id}:${ed.version}:${hash(JSON.stringify(selected))}`}
                  extensions={props.extensions}
                  orgId={props.orgId}
                  orgSlug={props.orgSlug}
                  doc={doc}
                  page={page}
                  section={selected}
                  commit={commit}
                  disabled={false}
                />
              ) : (
                <>
                  <PageSettings
                    key={`page:${page.id}:${ed.version}`}
                    page={page}
                    disabled={false}
                    commit={commit}
                  />
                  {page.scene ? (
                    <button
                      type="button"
                      className="adm-btn"
                      onClick={() => setSelection({ kind: 'scene' })}
                    >
                      <Icon name="cube" size={16} />
                      {t('studio.inspector.openScene')}
                    </button>
                  ) : (
                    // 3D演出のないページ：ページ設定の下に 3D演出の追加を出す
                    <SceneEditor
                      key={`scene:${page.id}:${ed.version}:none`}
                      orgId={props.orgId}
                      orgSlug={props.orgSlug}
                      page={page}
                      pages={doc.pages}
                      commit={commit}
                      disabled={false}
                    />
                  )}
                </>
              )}
            </div>
          )}
          {rightTab === 'ai' &&
            (readOnly ? (
              <p className="adm-muted">{t('studio.readOnly')}</p>
            ) : (
              <AiPanel
                orgId={props.orgId}
                base={base}
                headRevisionId={head.id}
                suggestDraft={props.initial.revision.number <= 1}
                targets={[
                  { ref: null, label: t('studio.ai.targetSite') },
                  {
                    ref: `page:${page.id}`,
                    label: t('studio.ai.targetPage', { name: page.title }),
                  },
                  ...(selected
                    ? [
                        {
                          ref: `section:${selected.id}`,
                          label: t('studio.ai.targetSelected', { name: labels.section(selected) }),
                        },
                      ]
                    : []),
                ]}
                disabled={false}
                onApplied={onAiApplied}
                onUndo={async (revisionId) => {
                  const list = await ed.loadRevisions();
                  const rev = list.find((r) => r.id === revisionId);
                  if (rev) await ed.revisionAction(rev, 'undo');
                }}
              />
            ))}
          {rightTab === 'design' &&
            (readOnly ? (
              <p className="adm-muted">{t('studio.inspector.designReadOnly')}</p>
            ) : (
              <ThemeEditor
                key={`theme:${ed.version}:${hash(JSON.stringify(doc.theme))}`}
                orgId={props.orgId}
                orgSlug={props.orgSlug}
                doc={baseDoc}
                commit={ed.commit}
                disabled={false}
                brandLocked={brandLocked}
                canManageBrand={!!props.canManageBrand}
                onBrandLock={async (locked) => {
                  try {
                    await apiFetch(`${base}/brand-lock`, { method: 'PUT', body: { locked } });
                    setBrandLocked(locked);
                    ed.notify({
                      kind: 'ok',
                      text: locked ? t('studio.brand.locked') : t('studio.brand.unlocked'),
                    });
                  } catch (e) {
                    ed.notify({
                      kind: 'error',
                      text: e instanceof ApiError ? e.message : t('common.unexpectedError'),
                    });
                  }
                }}
              />
            ))}
          {rightTab === 'languages' && (
            <Languages
              base={base}
              doc={baseDoc}
              headRevisionId={head.id}
              editLang={editLang}
              onEditLang={setEditLang}
              commit={ed.commit}
              onReload={ed.reloadLatest}
              uiLocale={uiLocale}
              readOnly={readOnly}
            />
          )}
          {rightTab === 'history' && (
            <History
              base={base}
              revisions={ed.revisions}
              headId={head.id}
              readOnly={readOnly}
              onUndo={(r) => void ed.revisionAction(r, 'undo')}
              onRestore={(r) => void ed.revisionAction(r, 'restore')}
            />
          )}
        </div>
      </aside>

      {/* 短い知らせ（保存・取り消し・エラー） */}
      <div className="vx-toasts" aria-live="polite">
        {ed.notices.map((n) => (
          <div
            key={n.id}
            className={`vx-toast ${n.kind === 'ok' ? 'adm-alert--ok' : 'adm-alert--error'}`}
            data-kind={n.kind}
            role={n.kind === 'ok' ? 'status' : 'alert'}
            data-testid="studio-notice"
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              {n.text}
              {n.changes && n.changes.length > 0 && (
                <span className="vx-toast__changes">
                  {' — '}
                  {n.changes
                    .slice(0, 3)
                    .map((c) => labels.change(c))
                    .join(uiLocale === 'ja' ? '、' : ', ')}
                </span>
              )}
            </div>
            <button
              type="button"
              className="adm-btn adm-btn--small adm-btn--icon"
              onClick={() => ed.dismiss(n.id)}
              aria-label={t('common.close')}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

function ExtensionAdd({
  extensions,
  onAdd,
}: {
  extensions: StudioExtension[];
  onAdd: (s: ReturnType<typeof createExtensionBlockSection>, name: string) => Promise<void>;
}) {
  const t = useT();
  return (
    <form
      className="adm-row"
      aria-label={t('studio.add.extension')}
      onSubmit={async (e) => {
        e.preventDefault();
        const [extId, blockId] = String(new FormData(e.currentTarget).get('block') ?? '').split(
          '#',
        );
        const ext = extensions.find((x) => x.extensionId === extId);
        const block = ext?.blocks.find((b) => b.id === blockId);
        if (!ext || !block) return;
        const settings: Record<string, string | number | boolean> = {};
        for (const f of block.settings) if (f.default !== undefined) settings[f.key] = f.default;
        await onAdd(
          createExtensionBlockSection({
            extensionId: ext.extensionId,
            blockId: block.id,
            name: block.name,
            settings,
          }),
          block.name,
        );
      }}
    >
      <label className="adm-field">
        <span>{t('studio.add.extension')}</span>
        <select name="block">
          {extensions.flatMap((x) =>
            x.blocks.map((b) => (
              <option key={`${x.extensionId}#${b.id}`} value={`${x.extensionId}#${b.id}`}>
                {x.name}：{b.name}
                {x.effective !== 'active'
                  ? ` (${x.effective === 'suspended' ? t('studio.add.suspended') : t('studio.add.disabled')})`
                  : ''}
              </option>
            )),
          )}
        </select>
      </label>
      <button className="adm-btn" style={{ alignSelf: 'end' }}>
        {t('common.add')}
      </button>
    </form>
  );
}

export type { EditOp };
