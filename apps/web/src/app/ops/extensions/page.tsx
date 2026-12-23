import type { Metadata } from 'next';
import { pageOperator } from '@/server/page-auth';
import { OpsExtensionsClient } from './OpsExtensionsClient';

export const metadata: Metadata = { title: '拡張の審査' };

/** 運営者だけが開ける（運営者でなければ存在を知らせないため 404） */
export default async function OpsExtensionsPage() {
  await pageOperator('/ops/extensions');
  return (
    <main className="adm-main">
      <div className="adm-pagehead">
        <div>
          <h1 className="adm-h1">拡張の審査・停止</h1>
          <p className="adm-muted">
            版を停止すると、導入先の公開ページではブロックが代わりの表示になり、イベントと API
            も止まります。導入先の所有者・管理者と開発者には、メールで知らせます。
          </p>
        </div>
      </div>
      <OpsExtensionsClient />
    </main>
  );
}
