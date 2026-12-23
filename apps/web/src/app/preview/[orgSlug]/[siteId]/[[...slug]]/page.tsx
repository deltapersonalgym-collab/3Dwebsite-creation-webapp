import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { localizeDocument, siteLangs, type SiteLang } from '@mirai/site-schema';
import { getT } from '@/i18n/server';
import { assetFileUrl } from '@/lib/asset-url';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { listAssets } from '@/server/services/assets';
import { getDraft } from '@/server/services/sites';
import { draftStills } from '@/server/services/stills';
import { SitePage } from '@/site-renderer/SitePage';
import { Draft } from '../../../Draft';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return {
    title: t('publish.preview.title'),
    robots: { index: false, follow: false },
  };
}

/**
 * 下書きを公開ページと同じ描画で全画面表示する（組織のメンバーだけ）。
 * 実機・端末幅・動きを減らす設定・WebGL無効での確認に使う。公開版は M05。
 */
export default async function DraftPreview({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; siteId: string; slug?: string[] }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { orgSlug, siteId, slug } = await params;
  const { lang: qLang } = await searchParams;
  const path = (slug ?? []).map(decodeURIComponent).join('/');
  const base = `/preview/${orgSlug}/${siteId}`;
  const { my, ctx, user } = await pageOrg(orgSlug, `${base}/${path}`);
  const { t } = await getT(user);
  const draft = await orNotFound(getDraft(ctx, siteId));
  // 翻訳版の下書き（?lang=ko）。サイトで使う言語だけ。未公開の言語もここ（ログインした組織のメンバー）では確かめられる
  const langs = siteLangs(draft.document);
  const lang = langs.find((l) => l === qLang) ?? langs[0]!;
  const doc = localizeDocument(draft.document, lang as SiteLang);
  const page = doc.pages.find((p) => p.slug === path);
  if (!page) notFound();
  const [assets, stills] = await Promise.all([
    listAssets(ctx),
    draftStills(ctx, siteId, draft.document),
  ]);
  const illustrative = new Set(
    assets.filter((a) => a.asset.rights === 'generic').map((a) => a.asset.id),
  );
  const orgId = my.org.id;
  return (
    <Draft
      bar={
        <>
          <span>{t('publish.preview.bar', { number: String(draft.revision.number) })}</span>
          <Link href={`/app/${orgSlug}/sites/${siteId}`}>{t('publish.preview.backToStudio')}</Link>
        </>
      }
    >
      <SitePage
        ctx={{
          doc,
          page,
          mode: 'preview',
          lang,
          languages:
            langs.length > 1
              ? langs.map((l) => ({
                  lang: l,
                  href: `${base}${path ? `/${path}` : ''}${l === langs[0] ? '' : `?lang=${l}`}`,
                }))
              : undefined,
          assetUrl: (ref) => assetFileUrl(orgId, ref),
          pageHref: (id) => {
            const target = doc.pages.find((p) => p.id === id);
            const q = lang === langs[0] ? '' : `?lang=${lang}`;
            return target && target.slug ? `${base}/${target.slug}${q}` : `${base}${q}`;
          },
          isIllustrative: (ref) => illustrative.has(ref.assetId),
          stills: (id) => stills.get(id) ?? null,
        }}
      />
    </Draft>
  );
}
