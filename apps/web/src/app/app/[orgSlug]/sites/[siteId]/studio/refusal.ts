import { EditError } from '@mirai/site-schema';
import type { Translate } from '@/i18n/t';

/** Says why a change is not possible, or null when nobody but a developer could use the reason. */
export function refusal(error: unknown, t: Translate): string | null {
  if (!(error instanceof EditError)) return null;
  const { code, fault } = error;
  const reason = fault
    ? t(`canvas.fault.${fault.fault}`, { ...fault })
    : code === 'not_found'
      ? t('canvas.fault.gone')
      : null;
  return reason && t('canvas.save.invalidBecause', { reason });
}
