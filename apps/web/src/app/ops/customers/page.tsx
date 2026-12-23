import type { Metadata } from 'next';
import { hasAi } from '@/server/config';
import { pageOperator } from '@/server/page-auth';
import { OpsCustomersClient } from './OpsCustomersClient';

export const metadata: Metadata = { title: '顧客管理' };

/** 運営者だけが開ける（運営者でなければ存在を知らせないため 404） */
export default async function OpsCustomersPage() {
  await pageOperator('/ops/customers');
  return (
    <main className="adm-main">
      <OpsCustomersClient ai={hasAi()} />
    </main>
  );
}
