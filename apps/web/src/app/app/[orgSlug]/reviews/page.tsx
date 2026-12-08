import type { Metadata } from 'next';
import Link from 'next/link';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { listPendingReviews } from '@/server/services/reviews';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('publish.reviews.title') };
}

/** 組織の承認待ちの一覧。承認・差し戻しは各サイトの公開の画面で、差分を見てから行う */
export default async function ReviewsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/reviews`);
  const { t, dt } = await getT(user);
  const { required, reviews } = await listPendingReviews(ctx);
  const approver = can(my.role, 'site.approve');
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">{t('publish.reviews.title')}</h1>
      <p className="adm-muted">
        {required ? t('publish.reviews.required') : t('publish.reviews.optional')}
        {approver ? t('publish.reviews.approver') : t('publish.reviews.viewer')}
      </p>
      <div className="adm-card adm-scroll">
        <table className="adm-table" data-testid="pending-reviews">
          <thead>
            <tr>
              <th>{t('publish.reviews.colSite')}</th>
              <th>{t('publish.reviews.colVersion')}</th>
              <th>{t('publish.reviews.colRequest')}</th>
              <th>{t('publish.reviews.colNote')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {reviews.length === 0 && (
              <tr>
                <td colSpan={5} className="adm-muted">
                  {t('publish.reviews.empty')}
                </td>
              </tr>
            )}
            {reviews.map((r) => (
              <tr key={r.id}>
                <td>{r.siteName}</td>
                <td>{t('publish.version', { number: String(r.revisionNumber) })}</td>
                <td>
                  {r.requestedByName}
                  <div className="adm-muted">{dt(r.createdAt)}</div>
                </td>
                <td>{r.requestNote ?? ''}</td>
                <td>
                  <Link
                    className="adm-btn adm-btn--small"
                    href={`/app/${orgSlug}/sites/${r.siteId}/publish#review`}
                  >
                    {approver ? t('publish.reviews.review') : t('common.open')}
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
