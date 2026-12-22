import type { ReactNode } from 'react';
import { ClientTexts } from '@/i18n/ClientTexts';

/** Drafts shown to people without an account. */
export default function ShareLayout({ children }: { children: ReactNode }) {
  return <ClientTexts>{children}</ClientTexts>;
}
