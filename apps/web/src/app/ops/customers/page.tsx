import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { pageUser } from '@/server/page-auth';
import { OpsCustomersClient } from './OpsCustomersClient';

export const metadata: Metadata = { title: '顧客管理' };

/** 運営者だけが開ける（運営者でなければ存在を知らせないため 404） */
export default async function OpsCustomersPage() {
  const user = await pageUser('/ops/customers');
  if (user.platformRole !== 'operator' || user.disabledAt) notFound();
  return (
    <main className="adm-main adm-stack ext-ops">
      <h1 className="adm-h1" style={{ margin: 0 }}>
        顧客管理
      </h1>
      <p className="adm-muted">
        組織ごとに、契約の状態・決済サービスとの照合・利用量・問い合わせを確かめます。決済サービスの状態の取り直しは監査履歴に残ります。
        個別の契約の付与・取り消しは管理コマンド（<code>plan grant</code>／<code>plan revoke</code>
        ）で行います。
      </p>
      <OpsCustomersClient />
    </main>
  );
}
