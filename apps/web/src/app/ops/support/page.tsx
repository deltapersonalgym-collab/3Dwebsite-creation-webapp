import type { Metadata } from 'next';
import { pageOperator } from '@/server/page-auth';
import { OpsSupportClient } from './OpsSupportClient';

export const metadata: Metadata = { title: '問い合わせ対応' };

/** 運営者だけが開ける（運営者でなければ存在を知らせないため 404） */
export default async function OpsSupportPage() {
  await pageOperator('/ops/support');
  return (
    <main className="adm-main">
      <OpsSupportClient />
    </main>
  );
}
