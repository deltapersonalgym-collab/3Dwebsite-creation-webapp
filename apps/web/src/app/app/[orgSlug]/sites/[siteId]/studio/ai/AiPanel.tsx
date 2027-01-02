'use client';

import { Fragment, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import type { MessageKey } from '@/i18n/t';
import { BRIEF_MAX } from '@/lib/brief';
import { useDoc, useStudio } from '../context';
import { findSection, isBlank, otherAreas, scopeFor } from '../model';
import { SeePlans } from '../SeePlans';
import { isActive, useAiChat, type AiRun } from './chat';
import { Blocked, Used } from './Limits';

/** What a request can be about: a whole new site, or a part of this one. */
interface Area {
  /** `before` is the area of the request that the AI has a question about. */
  id: 'new' | 'before' | 'site' | 'page' | 'selection';
  label: string;
  /** Left out: the one of the earlier request. */
  scope?: string[] | null;
}

const NEW_SITE: MessageKey[] = [
  'panels.ai.newSite.cafe',
  'panels.ai.newSite.product',
  'panels.ai.newSite.studio',
];
const CHANGES: MessageKey[] = [
  'panels.ai.change.subject',
  'panels.ai.change.mood',
  'panels.ai.change.heading',
  'panels.ai.change.page',
];

/**
 * The conversation: one says in words what the site should be, watches it come into being, and goes on from there. The
 * server checks every answer and saves it as a revision, so it can be taken back like any other change.
 */
export function AiPanel() {
  const t = useT();
  const { source, state } = useDoc();
  const chat = useAiChat();
  const { runs, sending, waiting, usage, error } = chat;
  const field = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const last = runs.at(-1) ?? null;
  const blank = isBlank(source);
  // The newest change that still stands can be taken back here. The history has the earlier ones
  const undone = (id: string) => state.revisions.some((r) => r.id === id && r.undone);
  const standing = runs.findLast((r) => r.resultRevisionId && !undone(r.resultRevisionId));

  // The newest is at the bottom. Somebody who reads further up is left there, until something is sent
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    atEnd.current = true;
  }, [runs.length, sending]);
  useLayoutEffect(() => {
    if (atEnd.current) log.current!.scrollTop = log.current!.scrollHeight;
  });

  const empty = chat.loaded && !runs.length && !sending && !waiting;
  return (
    <section className="vx-chat" aria-label={t('editor.ai.ask')}>
      <div
        ref={log}
        className="vx-chat__log"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {empty && (
          <div className="vx-chat__start">
            <h3>{t(blank ? 'panels.ai.newSite.ask' : 'panels.ai.change.ask')}</h3>
            <p>{t(blank ? 'panels.ai.newSite.lead' : 'panels.ai.change.lead')}</p>
            <ul>
              {(blank ? NEW_SITE : CHANGES).map((key) => (
                <li key={key}>
                  <button
                    type="button"
                    className="vx-chat__example"
                    onClick={() => {
                      chat.setText(t(key));
                      field.current?.focus();
                    }}
                  >
                    {t(key)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <ol aria-label={t('editor.ai.recentList')}>
          {runs.map((run) => (
            <Turn
              key={run.id}
              run={run}
              before={runs.find((r) => r.id === run.parentRunId) ?? null}
              last={run === last && !sending}
              undo={run === standing}
            />
          ))}
          {(sending ?? waiting?.text) != null && (
            <li className="vx-turn">
              {(sending ?? waiting?.text) && (
                <p className="vx-turn__asked" data-user-content="">
                  {sending ?? waiting?.text}
                </p>
              )}
              {sending != null ? (
                <p className="vx-step" role="status">
                  <span className="vx-pulse" aria-hidden="true" />
                  {t('editor.ai.sending')}
                </p>
              ) : (
                usage?.blocked === 'email_unverified' && (
                  <div className="vx-turn__answer">
                    <p role="status">{t('panels.ai.waiting')}</p>
                    <button type="button" className="vx-btn" onClick={chat.takeWaiting}>
                      {t('panels.ai.rewrite')}
                    </button>
                  </div>
                )
              )}
            </li>
          )}
        </ol>
      </div>
      <div className="vx-chat__foot">
        {error && (
          <p role="alert" className="vx-note" data-tone="error">
            {error}
          </p>
        )}
        {usage && (
          <Blocked usage={usage} onVerified={() => void chat.loadUsage()} onError={chat.setError} />
        )}
        <Composer field={field} blank={blank} last={last} />
        {usage && <Used usage={usage} />}
      </div>
    </section>
  );
}

/** The field for the next request. Enter sends it. */
function Composer({
  field,
  blank,
  last,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  blank: boolean;
  last: AiRun | null;
}) {
  const t = useT();
  const labels = useLabels();
  const s = useStudio();
  const { source, page } = useDoc();
  const { text, setText, send, active, settling, sending, waiting, usage } = useAiChat();
  const [chosen, setChosen] = useState<Area['id'] | null>(null);

  // A request about a part that the AI has a question about comes back into the field, to be corrected and sent whole.
  // An answer about a new site is added to what was asked
  const open = last?.status === 'needs_input' && sending == null ? last : null;
  const [returned, setReturned] = useState<string | null>(null);
  if (open && open.id !== returned) {
    setReturned(open.id);
    setChosen(null);
    if (open.kind === 'edit' && !text) setText(open.instruction);
  }

  const selection = s.selection;
  const selected =
    selection && 'sectionId' in selection
      ? page.sections.find((x) => x.id === selection.sectionId)
      : undefined;
  const picked = selected ? labels.section(selected) : selection ? t('canvas.scene') : null;
  const parts: Area[] = [
    { id: 'site', label: t('panels.ai.wholeSite'), scope: null },
    { id: 'page', label: page.title, scope: [`page:${page.id}`] },
    ...(picked
      ? [{ id: 'selection' as const, label: picked, scope: scopeFor(selection, page.id) }]
      : []),
  ];
  /** The area of an earlier request, in the words of the screen. */
  const areaOf = (scope: string[] | null) => {
    if (!scope) return t('panels.ai.wholeSite');
    const names = scope.map((ref) => {
      const [kind, id = ''] = ref.split(':');
      if (kind === 'page') return source.pages.find((p) => p.id === id)?.title;
      if (kind === 'scene') return t('canvas.scene');
      const found = findSection(source, id);
      return found && labels.section(found.section);
    });
    return names.filter(Boolean).join(', ') || t('editor.ai.target');
  };
  const fresh: Area = { id: 'new', label: t(blank ? 'panels.ai.makeNew' : 'panels.ai.remake') };
  const areas: Area[] = open
    ? open.kind === 'draft'
      ? [{ id: 'before', label: t('editor.ai.answer') }, fresh]
      : [{ id: 'before', label: areaOf(open.scope) }, ...otherAreas(open, parts), fresh]
    : blank
      ? [fresh, ...parts]
      : [...parts, fresh];
  const area = areas.find((a) => a.id === chosen) ?? areas[0]!;
  const draft = area.id === 'new';
  const answering = open?.kind === 'draft' && !draft;
  // Until the new site is here, it is not known whether a request is about it or begins one
  const busy = sending != null || !!active || settling || !!waiting || !!usage?.blocked;

  const submit = async () => {
    const instruction = text.trim();
    if (!instruction || busy) return;
    setText('');
    const ok = await send(
      draft
        ? { kind: 'draft', instruction, scope: null }
        : answering
          ? { parentRunId: open!.id, instruction }
          : open
            ? { parentRunId: open.id, instruction, scope: area.scope }
            : {
                kind: 'edit',
                instruction,
                // Without a language the site's own language is meant
                ...(s.translating ? { contentLocale: s.lang } : {}),
                scope: area.scope,
              },
    );
    if (ok) setChosen(null);
    // What could not be sent goes back into the field, unless something new stands there
    else setText((now) => now || instruction);
  };

  return (
    <>
      <form
        method="post"
        className="vx-prompt vx-prompt--chat"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <textarea
          ref={field}
          name="instruction"
          rows={3}
          maxLength={BRIEF_MAX}
          value={text}
          aria-label={t(
            answering
              ? 'editor.ai.answer'
              : draft
                ? 'editor.ai.draftLabel'
                : open
                  ? 'editor.ai.correct'
                  : 'editor.ai.instruction',
          )}
          placeholder={
            answering
              ? t('editor.ai.answer')
              : t(draft ? 'panels.ai.draftExample' : 'panels.ai.editExample')
          }
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter also takes over a word from a Japanese or Korean keyboard. That one does not send
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="vx-prompt__foot">
          <span className="vx-select vx-select--quiet">
            <select
              value={area.id}
              aria-label={t('editor.ai.target')}
              onChange={(e) => setChosen(e.target.value as Area['id'])}
            >
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
            <Icon name="chevronDown" size={12} />
          </span>
          <button
            className="vx-iconbtn vx-prompt__send"
            disabled={busy || !text.trim()}
            aria-label={t('editor.ai.ask')}
            title={t('editor.ai.ask')}
          >
            <Icon name="arrowUp" size={16} />
          </button>
        </div>
      </form>
      {draft && !blank && <p className="vx-note">{t('panels.ai.draftReplaces')}</p>}
    </>
  );
}

/** What was asked, and what came of it. */
function Turn({
  run,
  before,
  last,
  undo,
}: {
  run: AiRun;
  before: AiRun | null;
  last: boolean;
  undo: boolean;
}) {
  const t = useT();
  const labels = useLabels();
  const { send, cancel, sending, active, usage } = useAiChat();
  // A request that goes on from another one begins with its words
  const asked =
    before && run.instruction.startsWith(before.instruction)
      ? run.instruction.slice(before.instruction.length).trim()
      : run.instruction;
  return (
    <li className="vx-turn" data-status={run.status}>
      {asked && (
        <p
          className="vx-turn__asked"
          data-testid={last ? 'ai-instruction' : undefined}
          data-user-content=""
        >
          {asked}
        </p>
      )}
      <div className="vx-turn__answer" aria-live={last ? 'polite' : undefined}>
        <span className="vx-visually-hidden" data-testid={last ? 'ai-status' : undefined}>
          {t(`studio.ai.status.${run.status}`)}
        </span>
        {isActive(run) && (
          <>
            <Working run={run} />
            <button type="button" className="vx-btn" onClick={() => void cancel()}>
              {t('editor.ai.cancel')}
            </button>
          </>
        )}
        {run.status === 'succeeded' && (
          <>
            <p>{run.summary ?? t('editor.ai.changedFallback')}</p>
            {run.kind === 'edit' &&
              (run.changes?.length ? (
                <ul className="vx-changes" aria-label={t('editor.ai.changes')}>
                  {run.changes.slice(0, 5).map((c, i) => (
                    <li key={i}>{labels.change(c)}</li>
                  ))}
                  {run.changes.length > 5 && (
                    <li>{t('editor.ai.moreChanges', { count: run.changes.length - 5 })}</li>
                  )}
                </ul>
              ) : (
                <p className="vx-note">{t('editor.ai.noChanges')}</p>
              ))}
            {run.notes?.map((n, i) => (
              <p key={i} className="vx-note">
                {n}
              </p>
            ))}
            {run.resultRevisionId && <UndoRun revisionId={run.resultRevisionId} offered={undo} />}
          </>
        )}
        {run.status === 'needs_input' && (
          <>
            <p>{t('editor.ai.questions')}</p>
            <ul className="vx-changes" aria-label={t('editor.ai.questions')}>
              {run.questions?.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </>
        )}
        {run.status === 'refused' && <p role={last ? 'alert' : undefined}>{run.summary}</p>}
        {run.status === 'failed' && (
          <>
            <p role={last ? 'alert' : undefined}>
              {run.error?.message ?? t('editor.ai.failed')} {t('editor.ai.draftUnchanged')}
            </p>
            {last && (
              <>
                <SeePlans error={run.error} />
                <button
                  type="button"
                  className="vx-btn"
                  disabled={sending != null || !!active || !!usage?.blocked}
                  onClick={() => void send({ parentRunId: run.id })}
                >
                  {t('editor.ai.retry')}
                </button>
              </>
            )}
          </>
        )}
        {run.status === 'cancelled' && <p>{t('editor.ai.cancelled')}</p>}
        {run.simulated && (
          <span className="vx-tag" title={t('studio.ai.simulatedHint')}>
            {t('studio.ai.simulated')}
          </span>
        )}
      </div>
    </li>
  );
}

const STEPS = ['look', 'write', 'build'] as const;

/** How far it is. A new site comes in steps, and the pages that are written are ticked off. */
function Working({ run }: { run: AiRun }) {
  const t = useT();
  if (run.status === 'queued')
    return (
      <p className="vx-step" role="status">
        <span className="vx-pulse" aria-hidden="true" />
        {run.error
          ? t('editor.ai.retrying', { attempts: run.attempts, message: run.error.message })
          : t('panels.ai.queued')}
      </p>
    );
  if (run.kind !== 'draft')
    return (
      <p className="vx-step" role="status">
        <span className="vx-pulse" aria-hidden="true" />
        {t('panels.ai.working')}
      </p>
    );
  const at = STEPS.indexOf(run.progress?.step ?? 'look');
  return (
    <>
      <ol className="vx-steps">
        {STEPS.slice(0, at + 1).map((step, i) => (
          <Fragment key={step}>
            <Step done={i < at}>
              {step === 'look' && i < at && run.progress?.siteName
                ? t('panels.ai.step.named', { name: run.progress.siteName })
                : t(`panels.ai.step.${step}`)}
            </Step>
            {step === 'write' &&
              run.progress?.pages?.map((p, n) => (
                <Step key={n} done={p.done} inner>
                  <span data-user-content="">{p.title}</span>
                </Step>
              ))}
          </Fragment>
        ))}
      </ol>
      <p className="vx-note">{t('panels.ai.watch')}</p>
    </>
  );
}

function Step({ done, inner, children }: { done: boolean; inner?: boolean; children: ReactNode }) {
  return (
    <li className="vx-step" data-done={done || undefined} data-inner={inner || undefined}>
      {done ? <Icon name="check" size={14} /> : <span className="vx-pulse" aria-hidden="true" />}
      {children}
    </li>
  );
}

function UndoRun({ revisionId, offered }: { revisionId: string; offered: boolean }) {
  const t = useT();
  const { store } = useStudio();
  const { state } = useDoc();
  const rev = state.revisions.find((r) => r.id === revisionId);
  if (rev?.undone) return <p className="vx-note">{t('studio.history.undone')}</p>;
  if (!offered) return null;
  return (
    <button
      type="button"
      className="vx-btn"
      onClick={() => {
        // The newest change is one step back; an older one is taken out from under the later ones
        if (state.head.id === revisionId) void store.undo();
        else if (rev) void store.undoRevision(rev);
      }}
    >
      {t('editor.ai.undo')}
    </button>
  );
}
