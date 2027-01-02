'use client';

import {
  defaultLang,
  newId,
  SITE_LANGS,
  sourceHash,
  translationStates,
  translationSummary,
  type GlossaryTerm,
  type SiteLang,
  type TranslationState,
} from '@mirai/site-schema';
import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { useLocale, useT } from '@/i18n/client';
import { useDoc, useStudio } from '../context';
import { MenuButton } from '@/components/Popover';
import { placeOf, textOf, typeTranslation } from '../held';
import { reasonOf } from '../refusal';
import { SeePlans } from '../SeePlans';
import { NATIVE } from '../TopBar';

interface TranslateRun {
  id: string;
  status: 'queued' | 'running' | 'needs_input' | 'refused' | 'succeeded' | 'failed' | 'cancelled';
  summary: string | null;
  notes: string[] | null;
  resultRevisionId: string | null;
  error: { code: string; message: string } | null;
  simulated: boolean;
}
const isActive = (r: TranslateRun | null): r is TranslateRun & { status: 'queued' | 'running' } =>
  !!r && (r.status === 'queued' || r.status === 'running');

/**
 * Languages of the site: which there are, which go public, and how far each translation is. People write
 * them, or AI does where the product has it. A person confirms its drafts before the language is published.
 */
export function LanguagesPanel() {
  const t = useT();
  const locale = useLocale();
  const s = useStudio();
  const { source } = useDoc();
  const { store } = s;
  const { request } = s.backend;
  const base = defaultLang(source);
  const extra = source.meta.languages ?? [];
  const free = SITE_LANGS.filter((l) => l !== base && !extra.some((e) => e.lang === l));
  const [run, setRun] = useState<TranslateRun | null>(null);

  useEffect(() => {
    if (!isActive(run)) return;
    const timer = setTimeout(async () => {
      try {
        const r = await request<{ run: TranslateRun }>('site', `/ai/runs/${run.id}`);
        setRun(r.run);
        if (r.run.status === 'succeeded' && r.run.resultRevisionId)
          await store.pull(r.run.resultRevisionId);
      } catch {
        setRun({ ...run });
      }
    }, 700);
    return () => clearTimeout(timer);
  }, [run, request, store]);

  const setLanguages = (next: { lang: SiteLang; publish: boolean }[], summary: string) =>
    s.commitSource(
      [
        {
          op: 'update_meta',
          changes: next.length ? { languages: next } : {},
          ...(next.length ? {} : { unset: ['languages'] }),
        },
      ],
      summary,
    );
  const add = (lang: SiteLang) => {
    if (
      setLanguages(
        [...extra, { lang, publish: false }],
        t('studio.lang.summaryAdd', { lang: NATIVE[lang] }),
      )
    )
      s.setLang(lang);
  };
  const remove = (lang: SiteLang) => {
    const ok = setLanguages(
      extra.filter((x) => x.lang !== lang),
      t('studio.lang.summaryRemove', { lang: NATIVE[lang] }),
    );
    if (ok)
      s.say({
        tone: 'info',
        text: t('canvas.removed', { name: NATIVE[lang] }),
        action: { label: t('canvas.putBack'), run: () => void store.undo() },
        until: store.get().settled,
      });
  };
  const translate = async (lang: SiteLang, keys?: string[]) => {
    try {
      if (!(await store.flush())) return s.say({ tone: 'error', text: t('canvas.save.unsaved') });
      const r = await request<{ run: TranslateRun }>('site', '/ai/runs', {
        body: {
          kind: 'translate',
          contentLocale: lang,
          responseLocale: locale,
          requestId: `req_${crypto.randomUUID()}`,
          baseRevisionId: store.get().head.id,
          ...(keys ? { translateKeys: keys } : {}),
        },
      });
      setRun(r.run);
    } catch (e) {
      s.fail(e);
    }
  };
  /** What is confirmed is the translation of the source text on screen, so both are tied together. */
  const approve = (lang: SiteLang, states: TranslationState[]) =>
    s.commitSource(
      [
        {
          op: 'set_translations',
          lang,
          entries: Object.fromEntries(
            states.flatMap((x) =>
              x.entry
                ? [[x.key, { ...x.entry, s: 'approved' as const, h: sourceHash(x.source) }]]
                : [],
            ),
          ),
        },
      ],
      t('studio.lang.summaryApprove', { lang: NATIVE[lang], count: states.length }),
    );

  const busy = isActive(run);
  return (
    <div className="vx-langs" data-testid="languages">
      <ul className="vx-langs__list" aria-label={t('studio.lang.list')}>
        <li data-lang={base}>
          <button
            type="button"
            className="vx-row vx-lang"
            aria-pressed={s.lang === base}
            onClick={() => s.setLang(base)}
          >
            <span lang={base}>{NATIVE[base]}</span>
            <small>{t('studio.lang.default')}</small>
          </button>
        </li>
        {extra.map((e) => {
          const sum = translationSummary(source, e.lang);
          return (
            <li key={e.lang} data-lang={e.lang}>
              <button
                type="button"
                className="vx-row vx-lang"
                aria-pressed={s.lang === e.lang}
                onClick={() => s.setLang(e.lang)}
              >
                <span lang={e.lang}>{NATIVE[e.lang]}</span>
                <small data-testid={`lang-${e.lang}-publish`} data-on={e.publish || undefined}>
                  {t(e.publish ? 'studio.lang.published' : 'studio.lang.notPublished')}
                </small>
              </button>
              <div className="vx-meter" data-testid={`lang-${e.lang}-summary`}>
                <span
                  className="vx-meter__bar"
                  style={{ '--share': sum.total ? sum.approved / sum.total : 0 } as never}
                />
                <span>
                  {t('panels.languages.progress', { approved: sum.approved, total: sum.total })}
                </span>
                {(['draft', 'stale', 'missing'] as const)
                  .filter((k) => sum[k] > 0)
                  .map((k) => (
                    <span key={k}>{t(`panels.languages.${k}`, { count: sum[k] })}</span>
                  ))}
              </div>
              {s.canEdit && (
                <div className="vx-langs__tools">
                  <label className="vx-check">
                    <input
                      type="checkbox"
                      checked={e.publish}
                      onChange={() =>
                        setLanguages(
                          extra.map((x) => (x.lang === e.lang ? { ...x, publish: !x.publish } : x)),
                          t(
                            e.publish
                              ? 'studio.lang.summaryPublishOff'
                              : 'studio.lang.summaryPublishOn',
                            { lang: NATIVE[e.lang] },
                          ),
                        )
                      }
                    />
                    {t('studio.lang.publishThis')}
                  </label>
                  {s.ai && sum.missing > 0 && (
                    <button
                      type="button"
                      className="vx-btn"
                      disabled={busy}
                      onClick={() => void translate(e.lang)}
                    >
                      <Icon name="spark" size={14} />
                      {t('panels.languages.translate', { count: sum.missing })}
                    </button>
                  )}
                  {sum.draft > 0 && (
                    <button
                      type="button"
                      className="vx-btn"
                      onClick={() =>
                        approve(
                          e.lang,
                          translationStates(source, e.lang).filter((x) => x.state === 'draft'),
                        )
                      }
                    >
                      {t('panels.languages.approveAll', { count: sum.draft })}
                    </button>
                  )}
                  <MenuButton
                    label={t('panels.layers.menu', { name: NATIVE[e.lang] })}
                    title={t('common.more')}
                    className="vx-iconbtn vx-iconbtn--s"
                    items={[{ label: t('common.delete'), danger: true, run: () => remove(e.lang) }]}
                  >
                    <Icon name="more" size={14} />
                  </MenuButton>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {s.canEdit && free.length > 0 && (
        <MenuButton
          label={t('studio.lang.add')}
          className="vx-btn"
          items={free.map((l) => ({ label: NATIVE[l], run: () => add(l) }))}
        >
          <Icon name="plus" size={14} />
          {t('studio.lang.add')}
        </MenuButton>
      )}
      {!extra.length && <p className="vx-note">{t('panels.languages.lead')}</p>}
      {run && (
        <div
          className="vx-run"
          role="status"
          data-testid="translate-status"
          data-status={run.status}
        >
          <p className="vx-run__status">
            {busy && <span className="vx-pulse" aria-hidden="true" />}
            {busy
              ? t('studio.lang.translating')
              : (run.summary ?? run.error?.message ?? t(`studio.ai.status.${run.status}`))}
            {run.simulated && (
              <span className="vx-tag" title={t('studio.ai.simulatedHint')}>
                {t('studio.ai.simulated')}
              </span>
            )}
          </p>
          <SeePlans error={run.error} />
          {run.notes?.map((n, i) => (
            <p key={i} className="vx-note">
              {n}
            </p>
          ))}
        </div>
      )}
      {s.translating && <Items lang={s.lang} approve={approve} translate={translate} busy={busy} />}
      <Glossary />
    </div>
  );
}

const PAGE = 60;

function Items({
  lang,
  approve,
  translate,
  busy,
}: {
  lang: SiteLang;
  approve: (lang: SiteLang, states: TranslationState[]) => boolean;
  translate: (lang: SiteLang, keys?: string[]) => Promise<void>;
  busy: boolean;
}) {
  const t = useT();
  const s = useStudio();
  const { source } = useDoc();
  const [all, setAll] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  /** Where somebody has typed. These stay, so that the list does not move away under the hands. */
  const [typed, setTyped] = useState<readonly string[]>([]);
  const states = translationStates(source, lang).map((x) => ({
    ...x,
    place: placeOf(lang, x.key),
  }));
  const { held } = s.store;
  const shown = states.filter(
    (x) => all || x.state !== 'approved' || typed.includes(x.place) || held.has(x.place),
  );
  const visible = shown.filter((x, i) => i < limit || held.has(x.place));
  const title = t('studio.lang.items', { lang: NATIVE[lang] });
  return (
    <section className="vx-add__group" aria-label={title}>
      <header className="vx-langs__head">
        <h3>{title}</h3>
        <label className="vx-check">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          {t('panels.languages.showAll')}
        </label>
      </header>
      <ul className="vx-tritems" data-testid="translation-items">
        {visible.map((x) => (
          <Item
            key={x.place}
            state={x}
            lang={lang}
            busy={busy}
            onType={() => setTyped((list) => (list.includes(x.place) ? list : [...list, x.place]))}
            onApprove={() => approve(lang, [x])}
            onTranslate={() => void translate(lang, [x.key])}
          />
        ))}
      </ul>
      {shown.length === 0 && <p className="vx-note">{t('studio.lang.allApproved')}</p>}
      {shown.length > visible.length && (
        <button type="button" className="vx-btn" onClick={() => setLimit((n) => n + PAGE)}>
          {t('panels.languages.more', { count: shown.length - visible.length })}
        </button>
      )}
    </section>
  );
}

/** A text and its translation. What is typed saves itself, as in every other field of the studio. */
function Item({
  state,
  lang,
  busy,
  onType,
  onApprove,
  onTranslate,
}: {
  state: TranslationState;
  lang: SiteLang;
  busy: boolean;
  onType: () => void;
  onApprove: () => void;
  onTranslate: () => void;
}) {
  const t = useT();
  const { canEdit, ai, store } = useStudio();
  const why = useId();
  const saved = textOf(state.entry?.v);
  const place = placeOf(lang, state.key);
  const held = store.held.get(place);
  /** The text as it is being typed, until the field is left. */
  const [draft, setDraft] = useState<string | null>(null);
  /** The translation that was there when the typing began. */
  const [before, setBefore] = useState(state.entry);
  const composing = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  /** Held back already when the list opens: this is the text somebody came back for. */
  const [cameFor] = useState(!!held);
  useEffect(() => {
    if (cameFor) field.current?.scrollIntoView({ block: 'center' });
  }, [cameFor]);
  const source = textOf(state.source);
  const leftOut = !!state.entry && !saved;
  const write = (text: string) => {
    setDraft(text);
    // Unfinished conversion of Japanese or Korean input is not text yet
    if (composing.current) return;
    onType();
    const summary = t('studio.lang.summaryEdit', { lang: NATIVE[lang] });
    typeTranslation(store, lang, state, text, before, summary);
  };
  const leave = () => {
    if (draft === null) return;
    write(draft);
    store.finish();
    setDraft(null);
  };
  return (
    <li className="vx-tritem" data-state={state.state} data-key={state.key}>
      <p className="vx-tritem__source" data-user-content="">
        {source}
      </p>
      {canEdit ? (
        // Without a `maxLength`: the browser would cut a longer text without a word
        <textarea
          ref={field}
          className="vx-textarea"
          rows={state.kind === 'text' ? 1 : 3}
          value={draft ?? held?.text ?? saved}
          lang={lang}
          placeholder={leftOut ? t('panels.languages.leftOut') : undefined}
          aria-label={t('studio.lang.translationOf', { source: source.slice(0, 40) })}
          aria-invalid={held ? true : undefined}
          aria-describedby={held && why}
          onFocus={() => setBefore(state.entry)}
          onChange={(e) => write(e.target.value)}
          onBlur={leave}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={(e) => {
            composing.current = false;
            write(e.currentTarget.value);
          }}
        />
      ) : leftOut ? (
        <p className="vx-note">{t('panels.languages.leftOut')}</p>
      ) : (
        <p lang={lang} data-user-content="">
          {saved}
        </p>
      )}
      {held && (
        <p id={why} className="vx-field__note" role="alert" data-tone="error">
          {reasonOf(held.error, t) ?? t('canvas.save.invalid')}
        </p>
      )}
      <div className="vx-tritem__foot">
        <small data-state={state.state}>{t(`studio.lang.state.${state.state}`)}</small>
        {held ? (
          <button
            type="button"
            className="vx-textbtn"
            onClick={() => {
              setDraft(null);
              store.release(place);
            }}
          >
            {t('canvas.putBack')}
          </button>
        ) : (
          canEdit && (
            <>
              {ai && (state.state === 'missing' || state.state === 'stale') && (
                <button type="button" className="vx-textbtn" disabled={busy} onClick={onTranslate}>
                  {t(
                    state.state === 'missing' ? 'panels.languages.ask' : 'studio.lang.retranslate',
                  )}
                </button>
              )}
              {state.entry && state.state !== 'approved' && (
                <button type="button" className="vx-textbtn" onClick={onApprove}>
                  {t(state.state === 'stale' ? 'studio.lang.keepStale' : 'studio.lang.approve')}
                </button>
              )}
            </>
          )
        )}
      </div>
    </li>
  );
}

function Glossary() {
  const t = useT();
  const s = useStudio();
  const { source } = useDoc();
  const [term, setTerm] = useState('');
  const items = source.glossary ?? [];
  const save = (next: GlossaryTerm[]) =>
    s.commitSource([{ op: 'set_glossary', items: next }], t('studio.lang.summaryGlossary'));
  if (!source.meta.languages?.length && !items.length) return null;
  return (
    <section className="vx-add__group" aria-label={t('studio.lang.glossary')}>
      <h3>{t('panels.languages.keepWords')}</h3>
      <p className="vx-note">{t('studio.lang.glossaryLead')}</p>
      <ul className="vx-words">
        {items.map((g) => (
          <li key={g.id}>
            <span data-user-content="">{g.term}</span>
            {g.mode !== 'keep' && (
              <small data-user-content="">
                {Object.values(g.translations ?? {})
                  .filter(Boolean)
                  .join(', ')}
              </small>
            )}
            {s.canEdit && (
              <button
                type="button"
                className="vx-iconbtn vx-iconbtn--s"
                aria-label={t('inspector.asset.remove', { label: g.term })}
                onClick={() => save(items.filter((x) => x.id !== g.id))}
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {s.canEdit && (
        <form
          method="post"
          className="vx-inlineform"
          aria-label={t('studio.lang.glossaryAdd')}
          onSubmit={(e) => {
            e.preventDefault();
            const v = term.trim();
            if (!v) return;
            if (save([...items, { id: newId('item'), term: v, mode: 'keep' }])) setTerm('');
          }}
        >
          <input
            className="vx-input"
            maxLength={200}
            value={term}
            aria-label={t('studio.lang.glossaryTerm')}
            placeholder={t('studio.lang.glossaryPlaceholder')}
            onChange={(e) => setTerm(e.target.value)}
          />
          <button className="vx-btn" disabled={!term.trim()}>
            {t('common.add')}
          </button>
        </form>
      )}
    </section>
  );
}
