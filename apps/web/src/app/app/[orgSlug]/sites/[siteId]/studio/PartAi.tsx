'use client';

import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import type { MessageKey } from '@/i18n/t';
import type { Selection } from './model';

export interface PartRun {
  id: string;
  status: 'queued' | 'running' | 'needs_input' | 'refused' | 'succeeded' | 'failed' | 'cancelled';
  instruction: string;
  scope: string[] | null;
  summary: string | null;
  questions: string[] | null;
  notes: string[] | null;
  error: { code: string; message: string; retryable: boolean } | null;
  simulated: boolean;
  mode: 'apply' | 'propose';
  proposal: {
    ops: unknown[];
    targets: string[];
    details: { target: string; label: string; before: string; after: string }[];
  } | null;
  decision: 'applied' | 'discarded' | 'stale' | null;
  usage: { latencyMs: number };
}

export const PART_ACTIVE = new Set<PartRun['status']>(['queued', 'running']);

/** 選んだ部品の種類ごとの依頼の例 */
function suggestions(sel: Selection, isCta: boolean): MessageKey[] {
  if (!sel) return [];
  if (sel.kind === 'scene') return ['studio.ai.suggest.halfRotate', 'studio.ai.suggest.warmLight'];
  if (isCta) return ['studio.ai.suggest.ctaAction'];
  if (sel.kind === 'element') return ['studio.ai.suggest.shorter', 'studio.ai.suggest.concrete'];
  return ['studio.ai.suggest.headingShorter'];
}

/**
 * 選んだ部品だけを AI に頼む。送るのは部品のIDと変えてよい項目と元の版。
 * 返答を待つ間も別の部品を手で編集できる。結果は変更前後を見て、適用・破棄を選ぶ。
 */
export function PartAi(props: {
  selection: Selection;
  targetLabel: string;
  allowedLabel: string;
  isCta: boolean;
  run: PartRun | null;
  /** この選択への依頼か（別の部品の依頼なら結果を出さずに案内だけ） */
  runIsForSelection: boolean;
  sending: boolean;
  error: string | null;
  previewing: boolean;
  disabled: boolean;
  onSend: (instruction: string) => void;
  onCancel: () => void;
  onApply: () => void;
  onDiscard: () => void;
  onTogglePreview: () => void;
}) {
  const t = useT();
  const labels = useLabels();
  const [text, setText] = useState('');
  const { run } = props;
  const active = !!run && PART_ACTIVE.has(run.status);
  const proposal =
    run && run.status === 'succeeded' && run.proposal && !run.decision ? run.proposal : null;
  return (
    <section className="vx-partai" aria-label={t('studio.ai.partTitle')} data-testid="part-ai">
      <header className="vx-partai__head">
        <Icon name="spark" size={16} />
        <h3>{t('studio.ai.partTitle')}</h3>
        <span className="adm-badge adm-badge--accent" data-testid="part-ai-target">
          {props.targetLabel}
        </span>
      </header>
      <p className="adm-muted">
        {t('studio.ai.partScope', { target: props.targetLabel, allowed: props.allowedLabel })}
      </p>
      <form
        className="adm-stack"
        style={{ gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          const v = text.trim();
          if (!v) return;
          props.onSend(v);
          setText('');
        }}
      >
        <label className="adm-field">
          <span className="vx-visually-hidden">{t('studio.ai.request')}</span>
          <textarea
            rows={2}
            maxLength={2000}
            value={text}
            placeholder={t('studio.ai.partPlaceholder')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            disabled={props.disabled}
          />
        </label>
        <div className="vx-chips">
          {suggestions(props.selection, props.isCta).map((k) => (
            <button
              key={k}
              type="button"
              className="vx-chip"
              disabled={props.disabled || active || props.sending}
              onClick={() => props.onSend(t(k))}
            >
              {t(k)}
            </button>
          ))}
        </div>
        <div className="adm-row">
          <button
            className="adm-btn adm-btn--accent"
            disabled={props.disabled || props.sending || active || !text.trim()}
          >
            <Icon name="spark" size={15} />
            {props.sending ? t('studio.ai.sending') : t('studio.ai.send')}
          </button>
        </div>
      </form>
      {props.error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {props.error}
        </div>
      )}
      {run && !props.runIsForSelection && (active || proposal) && (
        <p className="adm-muted" role="status">
          {t('studio.ai.otherPart')}
        </p>
      )}
      {run && props.runIsForSelection && (
        <div
          className="vx-partai__run"
          aria-live="polite"
          data-status={run.status}
          data-decision={run.decision ?? ''}
        >
          <div className="adm-row" style={{ justifyContent: 'space-between' }}>
            <span className="adm-badge" data-testid="part-ai-status">
              {active
                ? t('studio.ai.working')
                : proposal
                  ? t('studio.ai.proposed')
                  : run.decision === 'applied'
                    ? t('studio.ai.applied')
                    : run.decision === 'discarded'
                      ? t('studio.ai.discarded')
                      : run.decision === 'stale'
                        ? t('studio.ai.stale')
                        : t(`studio.ai.status.${run.status}`)}
            </span>
            {run.simulated && (
              <span className="adm-badge adm-badge--warn" title={t('studio.ai.simulatedHint')}>
                {t('studio.ai.simulated')}
              </span>
            )}
          </div>
          <div className="adm-muted vx-partai__instruction">{run.instruction}</div>
          {active && (
            <div className="ai-panel__progress">
              <span className="ai-panel__spinner" aria-hidden="true" />
              <span>{t('studio.ai.keepEditing')}</span>
              <button type="button" className="adm-btn adm-btn--small" onClick={props.onCancel}>
                {t('studio.ai.cancel')}
              </button>
            </div>
          )}
          {proposal && (
            <>
              {run.summary && <strong>{run.summary}</strong>}
              <ul className="vx-diff" aria-label={t('studio.ai.diff')} data-testid="part-ai-diff">
                {proposal.details.map((d) => (
                  <li key={d.target}>
                    <span className="vx-diff__label">{labels.path(d.label)}</span>
                    <span className="vx-diff__before">
                      <span className="vx-visually-hidden">{t('studio.ai.before')}</span>
                      {d.before || '—'}
                    </span>
                    <Icon name="chevronRight" size={14} />
                    <span className="vx-diff__after">
                      <span className="vx-visually-hidden">{t('studio.ai.after')}</span>
                      {d.after || '—'}
                    </span>
                  </li>
                ))}
              </ul>
              {run.notes?.map((n, i) => (
                <p key={i} className="adm-muted">
                  {n}
                </p>
              ))}
              <div className="adm-row">
                <button
                  type="button"
                  className="adm-btn adm-btn--small"
                  aria-pressed={props.previewing}
                  onClick={props.onTogglePreview}
                >
                  <Icon name="eye" size={15} />
                  {props.previewing ? t('studio.ai.showBefore') : t('studio.ai.showAfter')}
                </button>
                <span className="adm-top__spacer" />
                <button type="button" className="adm-btn adm-btn--small" onClick={props.onDiscard}>
                  {t('common.discard')}
                </button>
                <button
                  type="button"
                  className="adm-btn adm-btn--primary adm-btn--small"
                  onClick={props.onApply}
                  data-testid="part-ai-apply"
                >
                  {t('common.apply')}
                </button>
              </div>
            </>
          )}
          {run.status === 'needs_input' && run.questions && (
            <ul className="ai-panel__changes">
              {run.questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          )}
          {(run.status === 'refused' || run.status === 'failed') && (
            <div role="alert" className="adm-alert adm-alert--warn">
              {run.error?.message ?? run.summary}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
