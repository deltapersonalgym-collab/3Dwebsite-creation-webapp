import type { ZodIssue } from 'zod';
import type { UiLocale } from '@/i18n/locales';
import { formatDateTime, formatWait, interpolate, type Params } from '@/i18n/format';
import { ALL_MESSAGES } from '@/i18n/messages';
import { overLimitText, planNeedText, type OverLimit } from '@/i18n/plan-text';
import type { FileRefused } from '@/lib/files/refused';
import type { PlanFeatureDetails, PlanLimitDetails } from './billing/entitlements';
import { PLANS, type PlanKey } from './billing/plans';
import { SERVER_ERRORS } from './error-texts';
import { AppError } from './errors';
import { textsFor, translatorFor } from './texts';

const NEXT_MONTH: Record<UiLocale, string> = {
  ja: '来月1日',
  en: 'the 1st of next month',
  ko: '다음 달 1일',
};

type ServerErrorCode = keyof (typeof SERVER_ERRORS)['ja'];

/**
 * An error whose text comes from SERVER_ERRORS in every language, also in Japanese. The values that fill the text are
 * part of the details, where `localizeError` finds them again.
 */
export const refusal = (
  status: number,
  code: ServerErrorCode,
  params?: Params,
  details?: Record<string, unknown>,
) =>
  new AppError(
    status,
    code,
    interpolate(SERVER_ERRORS.ja[code], params, 'ja'),
    params || details ? { ...params, ...details } : undefined,
  );

/** What the rules of the schemas say, by their Japanese text */
const RULES = new Map<string, { code: ServerErrorCode; params?: Params }>();

/** The text for a rule of a schema. zod only carries strings, so this one leads back to its entry in SERVER_ERRORS */
export function rule(code: ServerErrorCode, params?: Params): string {
  const text = interpolate(SERVER_ERRORS.ja[code], params, 'ja');
  RULES.set(text, { code, params });
  return text;
}

/**
 * What to say about values that a schema refuses. zod has English sentences of its own for the rules without a text.
 * They are for developers, so the only one that is passed on is how long a text can be.
 */
export function validationText(locale: UiLocale, issues: readonly ZodIssue[]): string {
  for (const issue of issues) {
    const known = RULES.get(issue.message);
    if (known) return interpolate(SERVER_ERRORS[locale][known.code], known.params, locale);
    if (locale === 'ja' && /[ぁ-んァ-ヶ一-龠]/.test(issue.message)) return issue.message;
    if (issue.code === 'too_big' && issue.origin === 'string')
      return interpolate(SERVER_ERRORS[locale].too_long, { max: Number(issue.maximum) }, locale);
  }
  return textsFor(locale).errors.validation;
}

/**
 * Message of an error about the limits of a plan. The dictionary is the only source, also for the Japanese message of
 * the server. null: not one of these errors.
 *
 * - 402 `plan_limit` and `plan_feature`: what the plan does not allow, then which plan does
 * - 409 `over_plan_limits`: what has to shrink before a lower plan, or which plan holds it (`requiredPlan`)
 * - 409 `plan_change_scheduled`: an addition that the plan after a scheduled change would not allow
 */
export function planErrorText(locale: UiLocale, code: string, details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const t = translatorFor(locale);
  if (code === 'plan_limit') return planNeedText(t, locale, details as PlanLimitDetails);
  if (code === 'plan_feature') return planNeedText(t, locale, details as PlanFeatureDetails);
  if (code === 'over_plan_limits') {
    const { plan, over, requiredPlan } = details as {
      plan: PlanKey;
      over: OverLimit[];
      requiredPlan?: PlanKey;
    };
    const params = { plan: PLANS[plan].name, items: overLimitText(t, locale, over) };
    return requiredPlan
      ? t('errors.over_plan_limits_ended', { ...params, required: PLANS[requiredPlan].name })
      : t('errors.over_plan_limits', params);
  }
  if (code === 'plan_change_scheduled')
    return t('errors.plan_change_scheduled', {
      plan: PLANS[(details as { plan: PlanKey }).plan].name,
    });
  return null;
}

/** The answer about a file that cannot be used. The dictionary is the only source, as for plans. */
export const fileError = ({ status, code, params }: FileRefused) =>
  new AppError(status, code, interpolate(ALL_MESSAGES.errors.ja[code], params, 'ja'), params);

/**
 * API のエラー文言を利用者の言語にする。日本語はサーバーの詳しい文言のまま。
 * 英語・韓国語は辞書（errors と SERVER_ERRORS）の文言にし、辞書にないコードは汎用の文言（コード付き）にして日本語を混ぜない。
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
  const shared = textsFor(locale).errors;
  const d = details as
    | {
        retryAfterSeconds?: number;
        resetAt?: Date | string | null;
        timeZone?: string;
      }
    | undefined;
  const params = {
    ...plainValues(details),
    code,
    wait: formatWait(d?.retryAfterSeconds ?? 60, locale),
    minutes: Math.ceil((d?.retryAfterSeconds ?? 0) / 60),
    // AI の上限が戻る日（D-13）
    date: d?.resetAt
      ? formatDateTime(d.resetAt, locale, {
          dateOnly: true,
          style: 'long',
          timeZone: d.timeZone ?? 'Asia/Tokyo',
        })
      : NEXT_MONTH[locale],
  };
  const text = entry(shared, code) ?? entry(SERVER_ERRORS[locale], code);
  if (text) return interpolate(text, params, locale);
  if (code === 'bad_request' || code.startsWith('edit_')) return shared.validation;
  return interpolate(shared.generic, params, locale);
}

/** The draft did not take what the AI wanted to change, for a reason that somebody editing by hand would get too */
export const aiNotSaved = (locale: UiLocale, reason: string) =>
  interpolate(SERVER_ERRORS[locale].ai_not_saved, { reason }, locale);

/** What a row keeps of an error: its code, the Japanese sentence, and what fills the text of the code elsewhere */
export const storedError = (code: string, message: string, details: unknown) => ({
  code,
  message,
  params: plainValues(details),
});

/**
 * A row with the reason why its job failed. The row keeps the Japanese sentence, and whoever asks for it later reads
 * the text of the code in the own language.
 */
export function inLanguage<T extends { error: { code: string; message: string } | null }>(
  locale: UiLocale,
  row: T,
): T {
  const { error } = row;
  if (!error || locale === 'ja') return row;
  const { code, message, params } = error as { code: string; message: string; params?: Params };
  // `ai_<code of the editor>` (services/ai.ts)
  const refused = /^ai_(\w+)$/.exec(code)?.[1];
  const known = entry(textsFor(locale).errors, code) ?? entry(SERVER_ERRORS[locale], code);
  const text =
    refused && !known
      ? aiNotSaved(locale, localizeError(locale, refused, message))
      : localizeError(locale, code, message, params);
  return { ...row, error: { ...error, message: text } };
}

const entry = (texts: Record<string, string>, code: string): string | undefined =>
  Object.hasOwn(texts, code) ? texts[code] : undefined;

/** The details that can fill a text */
function plainValues(details: unknown): Params {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return {};
  return Object.fromEntries(
    Object.entries(details).filter(([, v]) => typeof v === 'string' || typeof v === 'number'),
  );
}
