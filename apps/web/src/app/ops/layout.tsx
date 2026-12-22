import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/Brand';
import { PRODUCT_NAME } from '@/lib/brand';
import { OpsNav } from './OpsNav';
import '../admin.css';

/** Screens of the people who run voxigon: customers, support and extension reviews. */
export default function OpsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="adm-top">
        <Link href="/app" aria-label={PRODUCT_NAME}>
          <Logo height={18} aria-hidden="true" />
        </Link>
        <OpsNav />
        <span className="adm-badge adm-badge--warn">運営者</span>
      </header>
      {children}
    </>
  );
}
