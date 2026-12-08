import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { pageUser } from '@/server/page-auth';
import { OpsExtensionsClient } from './OpsExtensionsClient';

export const metadata: Metadata = { title: '拡張の審査' };

/** 運営者だけが開ける（運営者でなければ存在を知らせないため 404） */
export default async function OpsExtensionsPage() {
  const user = await pageUser('/ops/extensions');
  if (user.platformRole !== 'operator' || user.disabledAt) notFound();
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1" style={{ margin: 0 }}>
        拡張の審査・停止
      </h1>
      <p className="adm-muted">
        提出された版の
        manifest・権限を確認して承認・却下します。問題のある版は停止すると、導入先の公開ページのブロックは代わりの表示になり、イベント・API
        も止まります。導入先の所有者・管理者と開発者にメールで知らせます。
      </p>
      <OpsExtensionsClient />
    </main>
  );
}
