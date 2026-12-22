import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getConfig } from '@/server/config';
import { pageUser } from '@/server/page-auth';
import { OpsInquiriesClient } from './OpsInquiriesClient';

export const metadata: Metadata = { title: 'Enterprise の相談' };

/** 運営者だけが開ける（運営者でなければ存在を知らせないため 404） */
export default async function OpsInquiriesPage() {
  const user = await pageUser('/ops/inquiries');
  if (user.platformRole !== 'operator' || user.disabledAt) notFound();
  return (
    <main className="adm-main adm-stack ext-ops">
      <h1 className="adm-h1" style={{ margin: 0 }}>
        Enterprise の相談
      </h1>
      <p className="adm-muted">
        Enterprise
        のページから届いた相談です。返信は、相談した人のメールアドレスに直接送ってください。
        届いてから{getConfig().SALES_INQUIRY_RETENTION_DAYS}
        日後に、状態にかかわらず自動で削除します。
      </p>
      <OpsInquiriesClient />
    </main>
  );
}
