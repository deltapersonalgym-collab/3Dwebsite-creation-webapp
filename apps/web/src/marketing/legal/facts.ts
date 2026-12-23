import { parseProcessors, processorRoles } from '@/lib/legal';
import { getConfig, type AppConfig } from '@/server/config';
import type { LegalFacts } from './text';

/** A setting that is still missing shows its own name. Production does not start without them. */
export function legalFacts(config: AppConfig = getConfig()): LegalFacts {
  const { processors } = parseProcessors(config.LEGAL_PROCESSORS);
  const named = (key: 'SELLER' | 'REPRESENTATIVE' | 'ADDRESS' | 'PHONE' | 'EMAIL') =>
    config[`LEGAL_${key}`] ?? `[LEGAL_${key}]`;
  return {
    seller: named('SELLER'),
    representative: named('REPRESENTATIVE'),
    address: named('ADDRESS'),
    phone: named('PHONE'),
    email: named('EMAIL'),
    processors: Object.fromEntries(
      processorRoles(config).map((role) => [
        role,
        processors[role] ?? `[LEGAL_PROCESSORS: ${role}]`,
      ]),
    ) as LegalFacts['processors'],
    days: {
      grace: config.BILLING_GRACE_DAYS,
      retention: config.BILLING_RETENTION_DAYS,
      deletion: config.ORG_DELETION_GRACE_DAYS,
      mail: config.EMAIL_RETENTION_DAYS,
      exports: config.ORG_EXPORT_RETENTION_DAYS,
      sales: config.SALES_INQUIRY_RETENTION_DAYS,
      login: Math.ceil(config.SESSION_MAX_HOURS / 24),
    },
  };
}
