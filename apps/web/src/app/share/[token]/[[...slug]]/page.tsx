import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { PlainPage } from '@/components/PlainPage';
import { getT } from '@/i18n/server';
import { getDb } from '@/server/db/client';
import { currentUser } from '@/server/http';
import {
  findShare,
  loadSharedDocument,
  shareCookieName,
  sharedStills,
  shareViewer,
} from '@/server/services/shares';
import { SitePage } from '@/site-renderer/SitePage';
import { Draft } from '../../../preview/Draft';
import { ShareGate } from './ShareGate';
import '../../../admin.css';

// 共有のリンク（識別子）を外部サイトへ Referer で渡さない・検索に載せない
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return {
    title: t('publish.share.title'),
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

/**
 * 下書きの限定共有。許可したメールアドレスで確認コードを受け取った人（または組織のメンバー）だけが見られる。
 * 閲覧の許可がなければ、確認コードの入力欄だけを表示する（サイト名も出さない）。
 */
export default async function SharedPreview({
  params,
}: {
  params: Promise<{ token: string; slug?: string[] }>;
}) {
  const { token, slug } = await params;
  const db = getDb();
  const share = await findShare(db, token);
  if (!share) notFound();
  const jar = await cookies();
  const user = await currentUser();
  const viewer = await shareViewer(
    db,
    share,
    jar.get(shareCookieName(share.id))?.value,
    user?.id ?? null,
  );
  if (!viewer) {
    return (
      <PlainPage>
        <ShareGate token={token} />
      </PlainPage>
    );
  }
  const shared = await loadSharedDocument(db, share);
  const doc = shared.document;
  const path = (slug ?? []).map(decodeURIComponent).join('/');
  const page = doc.pages.find((p) => p.slug === path);
  if (!page) notFound();
  const base = `/share/${token}`;
  const stills = await sharedStills(db, share, doc);
  const { t } = await getT(user);
  return (
    <Draft
      bar={
        <>
          <span>
            {t('publish.share.bar', {
              label: share.label,
              number: String(shared.revisionNumber),
            })}
          </span>
          <span className="draft-bar__viewer">
            {viewer.kind === 'email'
              ? t('publish.share.viewingAs', { email: viewer.email })
              : t('publish.share.viewingAsMember')}
          </span>
        </>
      }
    >
      <SitePage
        ctx={{
          doc,
          page,
          mode: 'preview',
          assetUrl: (ref) =>
            `/api/v1/share/${token}/assets/${ref.assetId}${ref.version ? `?v=${ref.version}` : ''}`,
          pageHref: (id) => {
            const target = doc.pages.find((p) => p.id === id);
            return target && target.slug ? `${base}/${target.slug}` : base;
          },
          isIllustrative: (ref) => shared.illustrative.has(ref.assetId),
          stills: (id) => stills.get(id) ?? null,
        }}
      />
    </Draft>
  );
}
