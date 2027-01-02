import { formatNumber, formatStorage, formatYen } from '@/i18n/format';
import type { UiLocale } from '@/i18n/locales';
import type { PublicPlan } from '@/server/billing/public-plans';
import { fill, textsOf } from '../texts';

type Row = keyof ReturnType<typeof textsOf>['plans']['rows'];

/** Name of the line, value, and whether the plan is without it. */
export function rowsOf(
  { limits: l, features: f, price }: PublicPlan,
  locale: UiLocale,
): [Row, string, boolean?][] {
  const { yes, no, from } = textsOf(locale).plans;
  // Limits of an individual contract are where the talk begins. A narrow column breaks after the number
  const most = (n: string) => (price.kind === 'contract' ? fill(from, { n: `${n}\u200b` }) : n);
  const number = (n: number) => formatNumber(n, locale);
  const has = (on: boolean): [string, boolean] => [on ? yes : no, !on];
  return [
    ['sites', most(number(l.sites))],
    [
      'customDomains',
      ...(l.customDomains ? ([most(number(l.customDomains))] as const) : has(false)),
    ],
    ['members', most(number(l.members))],
    ['storageMb', most(formatStorage(l.storageMb, locale))],
    ['languages', number(l.languages)],
    ...(l.aiMonthlyBudgetYen === null
      ? []
      : ([
          [
            'ai',
            ...(l.aiMonthlyBudgetYen
              ? ([most(formatYen(l.aiMonthlyBudgetYen, locale))] as const)
              : has(false)),
          ],
        ] as [Row, string, boolean?][])),
    ['badge', f.removeBadge ? no : yes],
    ['approvals', ...has(f.approvals)],
    ['auditLog', ...has(f.auditLog)],
    ['extensions', ...has(f.extensions)],
  ];
}
