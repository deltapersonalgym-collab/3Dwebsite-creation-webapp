import type { Metadata } from 'next';
import { getConfig } from '@/server/config';
import { pageOperator } from '@/server/page-auth';
import { OpsInquiriesClient } from './OpsInquiriesClient';

export const metadata: Metadata = { title: 'Enterprise の相談' };

/** 運営者だけが開ける（運営者でなければ存在を知らせないため 404） */
export default async function OpsInquiriesPage() {
  await pageOperator('/ops/inquiries');
  return (
    <main className="adm-main">
      <div className="adm-pagehead">
        <div>
          <h1 className="adm-h1">Enterprise の相談</h1>
          <p className="adm-muted">
            返信は、相談した人のメールアドレスに直接送ってください。相談は届いてから
            {getConfig().SALES_INQUIRY_RETENTION_DAYS}日後に、状態にかかわらず自動で削除します。
          </p>
        </div>
      </div>
      <OpsInquiriesClient />
    </main>
  );
}
