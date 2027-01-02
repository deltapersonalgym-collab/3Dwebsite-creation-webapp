'use client';

import { useState } from 'react';
import { useFormat, useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';
import { SeePlans } from '../SeePlans';
import type { Usage } from './chat';

/** What the server would answer to a request now, for the prompt about plans. */
const PLAN_ERROR: Record<NonNullable<Usage['blocked']>, string | null> = {
  email_unverified: null,
  free_allowance_unavailable: 'ai_free_allowance_unavailable',
  free_allowance_exhausted: 'ai_free_allowance_exhausted',
  org_budget_exceeded: 'ai_budget_exceeded',
};

function useDay() {
  const t = useT();
  const f = useFormat();
  return (at: string | null, timeZone: string) =>
    at ? f.dateTime(at, { dateOnly: true, style: 'long', timeZone }) : t('editor.ai.nextMonth');
}

/** Why the AI cannot be asked at the moment, and what helps. */
export function Blocked({
  usage,
  onVerified,
  onError,
}: {
  usage: Usage;
  onVerified: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const f = useFormat();
  const day = useDay();
  const [resend, setResend] = useState<'idle' | 'sending' | 'sent' | 'verified'>('idle');
  const { blocked, personal } = usage;
  if (!blocked) return null;
  const again = async () => {
    setResend('sending');
    try {
      const r = await apiFetch<{ alreadyVerified: boolean }>('/api/v1/auth/verify-email/resend', {
        body: {},
      });
      setResend(r.alreadyVerified ? 'verified' : 'sent');
      if (r.alreadyVerified) onVerified();
    } catch (e) {
      setResend('idle');
      onError(e instanceof ApiError ? e.message : t('editor.ai.error.send'));
    }
  };
  const reason: Record<NonNullable<Usage['blocked']>, () => string> = {
    email_unverified: () => t('editor.ai.admission.emailUnverified'),
    free_allowance_unavailable: () => t('editor.ai.admission.freeUnavailable'),
    free_allowance_exhausted: () =>
      t('editor.ai.admission.freeExhausted', {
        allowance: f.yen(personal?.allowanceYen ?? 0),
        remaining: f.yen(Math.floor(personal?.remainingYen ?? 0)),
        reserve: f.yen(personal?.reserveYen ?? 0),
        date: day(personal?.resetAt ?? null, usage.timeZone),
      }),
    org_budget_exceeded: () =>
      t('editor.ai.admission.orgExceeded', {
        budget: f.yen(usage.budgetYen),
        date: day(usage.resetAt, usage.timeZone),
      }),
  };
  return (
    <div role="alert" className="vx-callout" data-testid="ai-admission" data-state={blocked}>
      <p>{reason[blocked]()}</p>
      <SeePlans error={{ code: PLAN_ERROR[blocked], message: reason[blocked]() }} />
      {blocked === 'email_unverified' && (
        <>
          <button
            type="button"
            className="vx-btn"
            disabled={resend === 'sending' || resend === 'sent'}
            onClick={() => void again()}
          >
            {t('editor.ai.admission.resend')}
          </button>
          {resend === 'sent' && <p role="status">{t('editor.ai.admission.resent')}</p>}
          {resend === 'verified' && <p role="status">{t('editor.ai.admission.alreadyVerified')}</p>}
        </>
      )}
    </div>
  );
}

/** How much of the AI is used this month. */
export function Used({ usage }: { usage: Usage }) {
  const t = useT();
  const f = useFormat();
  const day = useDay();
  const { personal } = usage;
  if (usage.charge === 'personal' && personal)
    return (
      <p className="vx-note" data-testid="ai-free-usage" title={t('editor.ai.freeUsageHint')}>
        {t('editor.ai.freeUsage', {
          used: f.yen(personal.usedYen),
          allowance: f.yen(personal.allowanceYen),
          reserve: f.yen(personal.reserveYen),
          date: day(personal.resetAt, personal.timeZone),
        })}
      </p>
    );
  return (
    <div className="vx-meter" title={t('editor.ai.usageHint')}>
      <span>
        {t('editor.ai.usage', { used: f.yen(usage.usedYen), budget: f.yen(usage.budgetYen) })}
      </span>
      <span
        className="vx-meter__bar"
        data-near={usage.usedYen >= usage.budgetYen * 0.8 || undefined}
        style={{ '--share': Math.min(1, usage.usedYen / Math.max(1, usage.budgetYen)) } as never}
      />
    </div>
  );
}
