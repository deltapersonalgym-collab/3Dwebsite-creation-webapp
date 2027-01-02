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
    <main className="adm-main">
      <div className="adm-pagehead">
        <div>
          <h1 className="adm-h1">{t('publish.reviews.title')}</h1>
          <p className="adm-muted">
            {required ? t('publish.reviews.required') : t('publish.reviews.optional')}
            {approver ? t('publish.reviews.approver') : t('publish.reviews.viewer')}
          </p>
        </div>
      </div>
      {reviews.length === 0 ? (
        <p className="adm-empty" data-testid="pending-reviews">
          {t('publish.reviews.empty')}
        </p>
      ) : (
        <table
          className="adm-table adm-table--middle adm-table--stack"
          data-testid="pending-reviews"
        >
          <thead>
            <tr>
              <th>{t('publish.reviews.colSite')}</th>
              <th>{t('publish.reviews.colVersion')}</th>
              <th>{t('publish.reviews.colRequest')}</th>
              <th>{t('publish.reviews.colNote')}</th>
              <th>
                <span className="vx-visually-hidden">{t('publish.reviews.colAction')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {reviews.map((r) => (
              <tr key={r.id}>
                <td>{r.siteName}</td>
                <td>{t('publish.version', { number: String(r.revisionNumber) })}</td>
                <td data-label={t('publish.reviews.colRequest')}>
                  {r.requestedByName}
                  <span className="adm-sub">{dt(r.createdAt)}</span>
                </td>
                <td data-label={r.requestNote ? t('publish.reviews.colNote') : undefined}>
                  {r.requestNote}
                </td>
                <td className="adm-table__actions">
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
      )}
    </main>
  );
}
