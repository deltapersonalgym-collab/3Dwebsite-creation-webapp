import { EditError } from '@mirai/site-schema';
import type { Translate } from '@/i18n/t';

/** What is wrong with a change, or null when nobody but a developer could use the reason. */
export function reasonOf(error: unknown, t: Translate): string | null {
  if (!(error instanceof EditError)) return null;
  const { code, fault } = error;
  if (fault) return t(`canvas.fault.${fault.fault}`, { ...fault });
  return code === 'not_found' ? t('canvas.fault.gone') : null;
}

/** Says that a change is not possible, and why. */
export function refusal(error: unknown, t: Translate): string | null {
  const reason = reasonOf(error, t);
  return reason && t('canvas.save.invalidBecause', { reason });
}
