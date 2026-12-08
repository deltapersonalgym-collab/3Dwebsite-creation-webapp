import type { Metadata } from 'next';
import Link from 'next/link';
import { getDb } from '@/server/db/client';
import { pageUser } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';
import { planWithdrawal } from '@/server/services/lifecycle';
import { PRODUCT_NAME } from '@/lib/brand';
import { WithdrawClient } from './WithdrawClient';
import '../../admin.css';

export const metadata: Metadata = { title: 'アカウント' };

/** アカウント（M08：退会）。組織に属さない画面なので、組織の画面の外に置く */
export default async function AccountPage() {
  const user = await pageUser('/app/account');
  const [orgs, plan] = await Promise.all([
    listMyOrgs(getDb(), user.id),
    planWithdrawal(getDb(), user.id),
  ]);
  const back = orgs[0] ? `/app/${orgs[0].org.slug}` : '/app';
  return (
    <div className="adm">
      <header className="adm-top">
        <Link className="adm-top__brand" href="/app">
          {PRODUCT_NAME}
        </Link>
        <nav aria-label="管理メニュー">
          <a href={back}>管理画面に戻る</a>
        </nav>
        <span className="adm-top__spacer" />
        <span className="adm-muted">{user.displayName}</span>
      </header>
      <main className="adm-main adm-stack" style={{ maxWidth: 760 }}>
        <h1 className="adm-h1">アカウント</h1>
        <section className="adm-card adm-stack" aria-labelledby="account-info">
          <h2 id="account-info" className="adm-h2" style={{ margin: 0 }}>
            登録内容
          </h2>
          <dl className="forms-admin__fields">
            <dt>名前</dt>
            <dd>{user.displayName}</dd>
            <dt>メールアドレス</dt>
            <dd>{user.email}</dd>
          </dl>
        </section>
        <WithdrawClient plan={plan} />
      </main>
    </div>
  );
}
