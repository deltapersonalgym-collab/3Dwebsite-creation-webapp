import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { listAssets } from '@/server/services/assets';
import { getDraft } from '@/server/services/sites';
import { SitePage } from '@/site-renderer/SitePage';
import '@/site-renderer/site.css';
import './preview.css';

export const metadata: Metadata = {
  title: '下書きのプレビュー',
  robots: { index: false, follow: false },
};

/**
 * 下書きを公開ページと同じ描画で全画面表示する（組織のメンバーだけ）。
 * 実機・端末幅・動きを減らす設定・WebGL無効での確認に使う。公開版は M05。
 */
export default async function DraftPreview({
  params,
}: {
  params: Promise<{ orgSlug: string; siteId: string; slug?: string[] }>;
}) {
  const { orgSlug, siteId, slug } = await params;
  const path = (slug ?? []).map(decodeURIComponent).join('/');
  const base = `/preview/${orgSlug}/${siteId}`;
  const { my, ctx } = await pageOrg(orgSlug, `${base}/${path}`);
  const draft = await orNotFound(getDraft(ctx, siteId));
  const doc = draft.document;
  const page = doc.pages.find((p) => p.slug === path);
  if (!page) notFound();
  const illustrative = new Set(
    (await listAssets(ctx)).filter((a) => a.asset.rights === 'generic').map((a) => a.asset.id),
  );
  const orgId = my.org.id;
  return (
    <>
      <div className="draft-bar" role="note">
        <span>下書きのプレビュー（版 {draft.revision.number}）。公開されていません。</span>
        <Link href={`/app/${orgSlug}/sites/${siteId}`}>制作スタジオへ戻る</Link>
      </div>
      <SitePage
        ctx={{
          doc,
          page,
          mode: 'preview',
          assetUrl: (ref) =>
            `/api/v1/orgs/${orgId}/assets/${ref.assetId}/file${ref.version ? `?v=${ref.version}` : ''}`,
          pageHref: (id) => {
            const target = doc.pages.find((p) => p.id === id);
            return target && target.slug ? `${base}/${target.slug}` : base;
          },
          isIllustrative: (ref) => illustrative.has(ref.assetId),
        }}
      />
    </>
  );
}
