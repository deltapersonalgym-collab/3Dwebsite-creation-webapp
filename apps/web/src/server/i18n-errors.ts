import type { UiLocale } from '@/i18n/locales';
import { formatDateTime, interpolate } from '@/i18n/format';
import { ALL_MESSAGES, messagesFor } from '@/i18n/messages';
import { overLimitText, type OverLimit } from '@/i18n/plan-text';
import { createTranslator } from '@/i18n/t';
import { PLANS, type PlanKey } from './billing/plans';

const NEXT_MONTH: Record<UiLocale, string> = {
  ja: '来月1日',
  en: 'the 1st of next month',
  ko: '다음 달 1일',
};

type ErrorKey = keyof (typeof ALL_MESSAGES)['errors']['ja'];

/**
 * Message of an error about the limits of a plan. The dictionary is the only source, also for the Japanese message of
 * the server. null: not one of these errors.
 *
 * - 402 `plan_limit` and `plan_feature`: what the plan does not allow, then which plan does
 * - 409 `over_plan_limits`: what has to shrink before a change to a lower plan
 * - 409 `plan_change_scheduled`: an addition that the plan after a scheduled change would not allow
 */
export function planErrorText(locale: UiLocale, code: string, details: unknown): string | null {
  const d = (details ?? {}) as {
    limit?: string;
    feature?: string;
    max?: number;
    plan?: PlanKey;
    requiredPlan?: PlanKey | null;
    over?: OverLimit[];
  };
  const dict = ALL_MESSAGES.errors[locale] as Record<string, string>;
  if (code === 'over_plan_limits' && d.plan && d.over)
    return interpolate(
      dict.over_plan_limits!,
      {
        plan: PLANS[d.plan].name,
        items: overLimitText(createTranslator(messagesFor(locale), locale), d.over),
      },
      locale,
    );
  if (code === 'plan_change_scheduled' && d.plan)
    return interpolate(dict.plan_change_scheduled!, { plan: PLANS[d.plan].name }, locale);
  if (code !== 'plan_limit' && code !== 'plan_feature') return null;
  const what =
    (d.max === 0 ? dict[`${code}_${d.limit}_none`] : undefined) ??
    dict[`${code}_${d.limit ?? d.feature}`];
  if (!what || !d.plan) return null;
  const way = !d.requiredPlan
    ? dict.plan_way_contact!
    : code === 'plan_limit'
      ? dict.plan_way_limit!
      : dict.plan_way_feature!;
  const params = {
    plan: PLANS[d.plan].name,
    max: d.max,
    required: d.requiredPlan ? PLANS[d.requiredPlan].name : undefined,
  };
  const text = [what, way].map((s) => interpolate(s, params, locale));
  return text.join(locale === 'ja' ? '' : ' ');
}

/**
 * API のエラー文言を利用者の言語にする。日本語はサーバーの詳しい文言のまま。
 * 英語・韓国語は辞書（errors）の文言にし、辞書にないコードは汎用の文言（コード付き）にして日本語を混ぜない。
 */
export function localizeError(
  locale: UiLocale,
  code: string,
  message: string,
  details?: unknown,
): string {
  if (locale === 'ja') return message;
  const plan = planErrorText(locale, code, details);
  if (plan) return plan;
  const dict = ALL_MESSAGES.errors[locale] as Record<ErrorKey, string>;
  const d = details as
    | { retryAfterSeconds?: number; resetAt?: Date | string | null; timeZone?: string }
    | undefined;
  const params = {
    code,
    seconds: d?.retryAfterSeconds ?? '',
    // AI の上限が戻る日（D-13）
    date: d?.resetAt
      ? formatDateTime(d.resetAt, locale, {
          dateOnly: true,
          style: 'long',
          timeZone: d.timeZone ?? 'Asia/Tokyo',
        })
      : NEXT_MONTH[locale],
  };
  if (code in dict) return interpolate(dict[code as ErrorKey], params, locale);
  if (code === 'bad_request' || code.startsWith('edit_')) return dict.validation;
  return interpolate(dict.generic, params, locale);
}
