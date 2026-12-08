import Link from 'next/link';
import type { ReactNode } from 'react';
import { PRODUCT_NAME } from '@/lib/brand';
import '../admin.css';

/** 運営者の画面（拡張の審査など）。組織の画面とは分ける */
export default function OpsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="adm">
      <header className="adm-top">
        <Link className="adm-top__brand" href="/app">
          {PRODUCT_NAME}
        </Link>
        <nav aria-label="運営メニュー">
          <a href="/ops/extensions" aria-current="page">
            拡張の審査
          </a>
        </nav>
        <span className="adm-top__spacer" />
        <span className="adm-badge adm-badge--warn">運営者</span>
      </header>
      {children}
    </div>
  );
}
