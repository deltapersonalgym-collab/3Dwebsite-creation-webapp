import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { pageUser } from '@/server/page-auth';
import { OpsSupportClient } from './OpsSupportClient';

export const metadata: Metadata = { title: '問い合わせ対応' };

/** 運営者だけが開ける（運営者でなければ存在を知らせないため 404） */
export default async function OpsSupportPage() {
  const user = await pageUser('/ops/support');
  if (user.platformRole !== 'operator' || user.disabledAt) notFound();
  return (
    <main className="adm-main adm-stack ext-ops">
      <h1 className="adm-h1" style={{ margin: 0 }}>
        問い合わせ対応
      </h1>
      <p className="adm-muted">
        返信は問い合わせの作成者にメールで届きます。顧客の画面では返信者を「運営チーム」と表示します。
      </p>
      <OpsSupportClient />
    </main>
  );
}
