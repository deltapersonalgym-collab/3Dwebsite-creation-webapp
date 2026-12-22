import type { ReactNode } from 'react';
import { DocumentLink } from '@/components/DocumentLink';
import { PRODUCT_NAME } from '@/lib/brand';
import { OpsNav } from './OpsNav';
import '../admin.css';

/** 運営者の画面（顧客管理・問い合わせ対応・拡張の審査）。組織の画面とは分ける */
export default function OpsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="adm">
      <header className="adm-top">
        <DocumentLink className="adm-top__brand" href="/app">
          {PRODUCT_NAME}
        </DocumentLink>
        <OpsNav />
        <span className="adm-top__spacer" />
        <span className="adm-badge adm-badge--warn">運営者</span>
      </header>
      {children}
    </div>
  );
}
