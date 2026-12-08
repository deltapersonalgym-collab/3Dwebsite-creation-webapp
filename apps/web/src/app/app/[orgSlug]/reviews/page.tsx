import type { Metadata } from 'next';
import Link from 'next/link';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { listPendingReviews } from '@/server/services/reviews';

export const metadata: Metadata = { title: '承認待ち' };

const dateTime = (d: Date) =>
  d.toLocaleString('ja-JP', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Tokyo',
  });

/** 組織の承認待ちの一覧。承認・差し戻しは各サイトの公開の画面で、差分を見てから行う */
export default async function ReviewsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/reviews`);
  const { required, reviews } = await listPendingReviews(ctx);
  const approver = can(my.role, 'site.approve');
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">承認待ち</h1>
      <p className="adm-muted">
        {required
          ? 'この組織では、承認を受けた版だけを公開できます。'
          : 'この組織では公開の承認は任意です（組織の設定で必須にできます）。'}
        {approver
          ? '公開の画面で、公開中の版との差分を確かめてから承認・差し戻ししてください。'
          : '承認・差し戻しは承認者・管理者・所有者が行います。'}
      </p>
      <div className="adm-card adm-scroll">
        <table className="adm-table" data-testid="pending-reviews">
          <thead>
            <tr>
              <th>サイト</th>
              <th>版</th>
              <th>依頼</th>
              <th>内容</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {reviews.length === 0 && (
              <tr>
                <td colSpan={5} className="adm-muted">
                  承認待ちはありません
                </td>
              </tr>
            )}
            {reviews.map((r) => (
              <tr key={r.id}>
                <td>{r.siteName}</td>
                <td>版 {r.revisionNumber}</td>
                <td>
                  {r.requestedByName}
                  <div className="adm-muted">{dateTime(r.createdAt)}</div>
                </td>
                <td>{r.requestNote ?? ''}</td>
                <td>
                  <Link
                    className="adm-btn adm-btn--small"
                    href={`/app/${orgSlug}/sites/${r.siteId}/publish#review`}
                  >
                    {approver ? '確認する' : '開く'}
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
