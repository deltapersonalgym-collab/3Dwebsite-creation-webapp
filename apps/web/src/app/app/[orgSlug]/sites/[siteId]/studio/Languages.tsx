'use client';

import {
  defaultLang,
  newId,
  SITE_LANGS,
  sourceHash,
  translationStates,
  translationSummary,
  type EditOp,
  type GlossaryTerm,
  type SiteDocument,
  type SiteLang,
  type TranslationState,
} from '@mirai/site-schema';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

const NATIVE: Record<SiteLang, string> = { ja: '日本語', en: 'English', ko: '한국어' };

interface TranslateRun {
  id: string;
  status: 'queued' | 'running' | 'needs_input' | 'refused' | 'succeeded' | 'failed' | 'cancelled';
  summary: string | null;
  notes: string[] | null;
  error: { message: string } | null;
  simulated: boolean;
}

/**
 * 言語：既定の言語・追加の言語・公開の対象・訳の状態（未訳・AIの下書き・更新の候補・確認済み）・用語の扱い。
 * AI の訳は下書きとして保存し、担当者が確認（承認）してから、言語ごとに公開の対象にする。
 */
export function Languages(props: {
  base: string;
  doc: SiteDocument;
  headRevisionId: string;
  editLang: SiteLang;
  onEditLang: (l: SiteLang) => void;
  commit: (ops: EditOp[], summary?: string) => Promise<boolean>;
  onReload: () => Promise<unknown>;
  uiLocale: 'ja' | 'en' | 'ko';
  readOnly: boolean;
}) {
  const t = useT();
  const { doc } = props;
  const def = defaultLang(doc);
  const extra = doc.meta.languages ?? [];
  const available = SITE_LANGS.filter((l) => l !== def && !extra.some((e) => e.lang === l));
  const [run, setRun] = useState<TranslateRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'attention' | 'all'>('attention');
  const lang: SiteLang = props.editLang !== def ? props.editLang : (extra[0]?.lang ?? def);

  useEffect(() => {
    if (!run || !['queued', 'running'].includes(run.status)) return;
    const timer = setTimeout(async () => {
      const r = await apiFetch<{ run: TranslateRun }>(`${props.base}/ai/runs/${run.id}`).catch(
        () => null,
      );
      if (!r) return setRun({ ...run });
      setRun(r.run);
      if (r.run.status === 'succeeded') await props.onReload();
    }, 700);
    return () => clearTimeout(timer);
  }, [run, props]);

  const setLanguages = (next: { lang: SiteLang; publish: boolean }[], summary: string) =>
    props.commit(
      [
        {
          op: 'update_meta',
          changes: next.length ? { languages: next } : {},
          unset: next.length ? undefined : ['languages'],
        },
      ],
      summary,
    );

  const translate = async (l: SiteLang, keys?: string[]) => {
    setError(null);
    try {
      const r = await apiFetch<{ run: TranslateRun }>(`${props.base}/ai/runs`, {
        body: {
          kind: 'translate',
          contentLocale: l,
          responseLocale: props.uiLocale,
          requestId: `req_${crypto.randomUUID()}`,
          baseRevisionId: props.headRevisionId,
          ...(keys ? { translateKeys: keys } : {}),
        },
      });
      setRun(r.run);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
    }
  };

  const approve = (l: SiteLang, states: TranslationState[]) =>
    props.commit(
      [
        {
          op: 'set_translations',
          lang: l,
          entries: Object.fromEntries(
            states
              .filter((s) => s.entry)
              // 確認したのは「いま表示している原文に対する訳」：承認を現在の原文の目印に結び直す
              .map((s) => [
                s.key,
                { ...s.entry!, s: 'approved' as const, h: sourceHash(s.source) },
              ]),
          ),
        },
      ],
      t('studio.lang.summaryApprove', { lang: NATIVE[l], count: states.length }),
    );

  const states = lang !== def ? translationStates(doc, lang) : [];
  const shown = states.filter((s) => filter === 'all' || s.state !== 'approved');
  const activeRun = !!run && ['queued', 'running'].includes(run.status);

  return (
    <div className="adm-stack vx-langs" data-testid="languages">
      <section className="adm-stack" style={{ gap: 8 }}>
        <h3 className="vx-langs__h">{t('studio.lang.title')}</h3>
        <p className="adm-muted" style={{ margin: 0 }}>
          {t('studio.lang.lead')}
        </p>
        <ul className="vx-langs__list" aria-label={t('studio.lang.list')}>
          <li data-lang={def}>
            <button
              type="button"
              className="vx-row"
              aria-pressed={props.editLang === def}
              onClick={() => props.onEditLang(def)}
            >
              <Icon name="globe" size={15} />
              <span className="vx-row__main" lang={def}>
                {NATIVE[def]}
              </span>
              <span className="adm-badge">{t('studio.lang.default')}</span>
            </button>
          </li>
          {extra.map((e) => {
            const sum = translationSummary(doc, e.lang);
            return (
              <li key={e.lang} data-lang={e.lang}>
                <button
                  type="button"
                  className="vx-row"
                  aria-pressed={props.editLang === e.lang}
                  onClick={() => props.onEditLang(e.lang)}
                >
                  <Icon name="globe" size={15} />
                  <span className="vx-row__main" lang={e.lang}>
                    {NATIVE[e.lang]}
                  </span>
                  <span
                    className={`adm-badge ${e.publish ? 'adm-badge--ok' : ''}`}
                    data-testid={`lang-${e.lang}-publish`}
                  >
                    {e.publish ? t('studio.lang.published') : t('studio.lang.notPublished')}
                  </span>
                </button>
                <div className="vx-langs__meta" data-testid={`lang-${e.lang}-summary`}>
                  {t('studio.lang.summary', {
                    approved: sum.approved,
                    total: sum.total,
                    draft: sum.draft,
                    stale: sum.stale,
                    missing: sum.missing,
                  })}
                </div>
                {!props.readOnly && (
                  <div className="adm-row" style={{ gap: 4 }}>
                    <label className="adm-row" style={{ gap: 4, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={e.publish}
                        onChange={(ev) =>
                          void setLanguages(
                            extra.map((x) =>
                              x.lang === e.lang ? { ...x, publish: ev.target.checked } : x,
                            ),
                            ev.target.checked
                              ? t('studio.lang.summaryPublishOn', { lang: NATIVE[e.lang] })
                              : t('studio.lang.summaryPublishOff', { lang: NATIVE[e.lang] }),
                          )
                        }
                      />
                      {t('studio.lang.publishThis')}
                    </label>
                    <button
                      type="button"
                      className="adm-btn adm-btn--small adm-btn--accent"
                      disabled={activeRun || sum.missing === 0}
                      onClick={() => void translate(e.lang)}
                    >
                      <Icon name="spark" size={14} />
                      {t('studio.lang.aiTranslate', { count: sum.missing })}
                    </button>
                    {sum.draft > 0 && (
                      <button
                        type="button"
                        className="adm-btn adm-btn--small"
                        onClick={() =>
                          void approve(
                            e.lang,
                            translationStates(doc, e.lang).filter((s) => s.state === 'draft'),
                          )
                        }
                      >
                        {t('studio.lang.approveAll', { count: sum.draft })}
                      </button>
                    )}
                    <button
                      type="button"
                      className="adm-btn adm-btn--small adm-btn--ghost adm-btn--danger"
                      onClick={() =>
                        confirm(t('studio.lang.removeConfirm', { lang: NATIVE[e.lang] })) &&
                        void setLanguages(
                          extra.filter((x) => x.lang !== e.lang),
                          t('studio.lang.summaryRemove', { lang: NATIVE[e.lang] }),
                        )
                      }
                    >
                      {t('common.delete')}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {!props.readOnly && available.length > 0 && (
          <form
            className="adm-row"
            aria-label={t('studio.lang.add')}
            onSubmit={(ev) => {
              ev.preventDefault();
              const l = new FormData(ev.currentTarget).get('lang') as SiteLang;
              void setLanguages(
                [...extra, { lang: l, publish: false }],
                t('studio.lang.summaryAdd', { lang: NATIVE[l] }),
              ).then((ok) => ok && props.onEditLang(l));
            }}
          >
            <label className="adm-field" style={{ flex: 1 }}>
              <span>{t('studio.lang.add')}</span>
              <select name="lang" defaultValue={available[0]}>
                {available.map((l) => (
                  <option key={l} value={l} lang={l}>
                    {NATIVE[l]}
                  </option>
                ))}
              </select>
            </label>
            <button className="adm-btn" style={{ alignSelf: 'end' }}>
              {t('common.add')}
            </button>
          </form>
        )}
        {error && (
          <div role="alert" className="adm-alert adm-alert--error">
            {error}
          </div>
        )}
        {run && (
          <div
            className="adm-alert adm-alert--ok"
            role="status"
            data-testid="translate-status"
            data-status={run.status}
          >
            {activeRun
              ? t('studio.lang.translating')
              : run.status === 'succeeded'
                ? run.summary
                : (run.error?.message ?? run.summary)}
            {run.simulated && (
              <span className="adm-badge adm-badge--warn"> {t('studio.ai.simulated')}</span>
            )}
            {run.notes?.map((n, i) => (
              <div key={i} className="adm-muted">
                {n}
              </div>
            ))}
          </div>
        )}
      </section>

      {lang !== def && states.length > 0 && (
        <section
          className="adm-stack"
          style={{ gap: 8 }}
          aria-label={t('studio.lang.items', { lang: NATIVE[lang] })}
        >
          <div className="adm-row" style={{ justifyContent: 'space-between' }}>
            <h3 className="vx-langs__h">{t('studio.lang.items', { lang: NATIVE[lang] })}</h3>
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as 'attention' | 'all')}
              aria-label={t('studio.lang.filter')}
            >
              <option value="attention">{t('studio.lang.filterAttention')}</option>
              <option value="all">{t('studio.lang.filterAll')}</option>
            </select>
          </div>
          <ul className="vx-tritems" data-testid="translation-items">
            {shown.slice(0, 80).map((s) => (
              <TranslationItem
                key={s.key}
                state={s}
                lang={lang}
                readOnly={props.readOnly}
                onSave={(v) =>
                  props.commit(
                    [
                      {
                        op: 'set_translations',
                        lang,
                        entries: { [s.key]: { v, s: 'approved', h: sourceHash(s.source) } },
                      },
                    ],
                    t('studio.lang.summaryEdit', { lang: NATIVE[lang] }),
                  )
                }
                onApprove={() => void approve(lang, [s])}
                onRetranslate={() => void translate(lang, [s.key])}
              />
            ))}
            {shown.length === 0 && <li className="adm-muted">{t('studio.lang.allApproved')}</li>}
          </ul>
        </section>
      )}

      <Glossary doc={doc} commit={props.commit} readOnly={props.readOnly} />
    </div>
  );
}

function TranslationItem(props: {
  state: TranslationState;
  lang: SiteLang;
  readOnly: boolean;
  onSave: (v: string | string[]) => void;
  onApprove: () => void;
  onRetranslate: () => void;
}) {
  const t = useT();
  const { state: s } = props;
  const current = s.entry?.v;
  const [text, setText] = useState(
    Array.isArray(current) ? current.join('\n') : typeof current === 'string' ? current : '',
  );
  const source = Array.isArray(s.source) ? s.source.join('\n') : s.source;
  return (
    <li className="vx-tritem" data-state={s.state} data-key={s.key}>
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <span
          className={`adm-badge ${s.state === 'approved' ? 'adm-badge--ok' : s.state === 'missing' ? 'adm-badge--danger' : 'adm-badge--warn'}`}
        >
          {t(`studio.lang.state.${s.state}`)}
        </span>
      </div>
      <div className="vx-tritem__src">{source}</div>
      {!props.readOnly && (
        <>
          <textarea
            rows={s.kind === 'multiline' || s.kind === 'list' ? 3 : 1}
            value={text}
            lang={props.lang}
            aria-label={t('studio.lang.translationOf', { source: source.slice(0, 40) })}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="adm-row" style={{ gap: 4 }}>
            <button
              type="button"
              className="adm-btn adm-btn--small adm-btn--primary"
              disabled={!text.trim()}
              onClick={() =>
                props.onSave(
                  s.kind === 'list'
                    ? text
                        .split('\n')
                        .map((x) => x.trim())
                        .filter(Boolean)
                    : text.trim(),
                )
              }
            >
              {t('studio.lang.saveApprove')}
            </button>
            {s.state === 'draft' && (
              <button type="button" className="adm-btn adm-btn--small" onClick={props.onApprove}>
                {t('studio.lang.approve')}
              </button>
            )}
            {s.state === 'stale' && (
              <button type="button" className="adm-btn adm-btn--small" onClick={props.onApprove}>
                {t('studio.lang.keepStale')}
              </button>
            )}
            {(s.state === 'stale' || s.state === 'missing') && (
              <button
                type="button"
                className="adm-btn adm-btn--small"
                onClick={props.onRetranslate}
              >
                <Icon name="spark" size={14} />
                {t('studio.lang.retranslate')}
              </button>
            )}
          </div>
        </>
      )}
    </li>
  );
}

function Glossary(props: {
  doc: SiteDocument;
  commit: (ops: EditOp[], summary?: string) => Promise<boolean>;
  readOnly: boolean;
}) {
  const t = useT();
  const items = props.doc.glossary ?? [];
  const save = (next: GlossaryTerm[]) =>
    props.commit([{ op: 'set_glossary', items: next }], t('studio.lang.summaryGlossary'));
  return (
    <section className="adm-stack" style={{ gap: 8 }} aria-label={t('studio.lang.glossary')}>
      <h3 className="vx-langs__h">{t('studio.lang.glossary')}</h3>
      <p className="adm-muted" style={{ margin: 0 }}>
        {t('studio.lang.glossaryLead')}
      </p>
      <ul className="vx-langs__list">
        {items.map((g) => (
          <li key={g.id} className="adm-row" style={{ justifyContent: 'space-between' }}>
            <span>
              <strong>{g.term}</strong>{' '}
              <span className="adm-muted">
                {g.mode === 'keep'
                  ? t('studio.lang.keep')
                  : Object.entries(g.translations ?? {})
                      .map(([l, v]) => `${NATIVE[l as SiteLang]}: ${v}`)
                      .join(' / ')}
              </span>
            </span>
            {!props.readOnly && (
              <button
                type="button"
                className="adm-btn adm-btn--small adm-btn--ghost"
                onClick={() => void save(items.filter((x) => x.id !== g.id))}
              >
                {t('common.delete')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {!props.readOnly && (
        <form
          className="adm-row"
          aria-label={t('studio.lang.glossaryAdd')}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const term = String(f.get('term') ?? '').trim();
            if (!term) return;
            void save([...items, { id: newId('item'), term, mode: 'keep' }]);
            e.currentTarget.reset();
          }}
        >
          <label className="adm-field" style={{ flex: 1 }}>
            <span>{t('studio.lang.glossaryTerm')}</span>
            <input name="term" maxLength={200} placeholder={t('studio.lang.glossaryPlaceholder')} />
          </label>
          <button className="adm-btn" style={{ alignSelf: 'end' }}>
            {t('studio.lang.keepAdd')}
          </button>
        </form>
      )}
    </section>
  );
}
