import type { ReactNode } from 'react';
import { ClientTexts } from '@/i18n/ClientTexts';

/** The inquiry form. */
export default function EnterpriseLayout({ children }: { children: ReactNode }) {
  return <ClientTexts>{children}</ClientTexts>;
}
