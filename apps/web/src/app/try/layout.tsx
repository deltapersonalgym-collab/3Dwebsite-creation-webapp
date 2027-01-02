import type { ReactNode } from 'react';
import { ClientTexts } from '@/i18n/ClientTexts';

/** The studio for somebody without an account. */
export default function TryLayout({ children }: { children: ReactNode }) {
  return <ClientTexts>{children}</ClientTexts>;
}
