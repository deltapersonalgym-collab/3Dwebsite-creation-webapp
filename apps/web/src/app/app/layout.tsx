import type { ReactNode } from 'react';
import { ClientTexts } from '@/i18n/ClientTexts';

/** The workspace, the studio and the account. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <ClientTexts>{children}</ClientTexts>;
}
