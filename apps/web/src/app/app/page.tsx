import { redirect } from 'next/navigation';
import { getDb } from '@/server/db/client';
import { pageUser } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';

export default async function AppIndex() {
  const user = await pageUser('/app');
  const orgs = await listMyOrgs(getDb(), user.id);
  if (orgs[0]) redirect(`/app/${orgs[0].org.slug}`);
  return (
    <main className="adm-main">
      <p>所属している組織がありません。招待メールのURLから参加してください。</p>
    </main>
  );
}
