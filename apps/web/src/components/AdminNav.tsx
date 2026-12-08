'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';

export function AdminNav({
  orgSlug,
  orgs,
  userName,
  canViewAudit = false,
  pendingReviews = 0,
}: {
  orgSlug: string;
  orgs: { slug: string; name: string }[];
  userName: string;
  /** 監査履歴を見られる（所有者・管理者） */
  canViewAudit?: boolean;
  /** 承認待ちの件数（M09） */
  pendingReviews?: number;
}) {
  const path = usePathname();
  const links = [
    {
      href: `/app/${orgSlug}`,
      label: 'サイト',
      match: (p: string) => p === `/app/${orgSlug}` || p.startsWith(`/app/${orgSlug}/sites`),
    },
    {
      href: `/app/${orgSlug}/assets`,
      label: '素材',
      match: (p: string) => p.startsWith(`/app/${orgSlug}/assets`),
    },
    {
      href: `/app/${orgSlug}/extensions`,
      label: '拡張の開発',
      match: (p: string) => p.startsWith(`/app/${orgSlug}/extensions`),
    },
    {
      href: `/app/${orgSlug}/reviews`,
      label: pendingReviews > 0 ? `承認待ち（${pendingReviews}）` : '承認待ち',
      match: (p: string) => p.startsWith(`/app/${orgSlug}/reviews`),
    },
    {
      href: `/app/${orgSlug}/members`,
      label: 'メンバー',
      match: (p: string) => p.startsWith(`/app/${orgSlug}/members`),
    },
    ...(canViewAudit
      ? [
          {
            href: `/app/${orgSlug}/audit`,
            label: '監査履歴',
            match: (p: string) => p.startsWith(`/app/${orgSlug}/audit`),
          },
        ]
      : []),
    {
      href: `/app/${orgSlug}/settings`,
      label: '組織の設定',
      match: (p: string) => p.startsWith(`/app/${orgSlug}/settings`),
    },
    {
      href: `/app/${orgSlug}/billing`,
      label: '契約・請求',
      match: (p: string) => p.startsWith(`/app/${orgSlug}/billing`),
    },
    {
      href: `/app/${orgSlug}/support`,
      label: '問い合わせ',
      match: (p: string) => p.startsWith(`/app/${orgSlug}/support`),
    },
  ];
  return (
    <>
      <label className="adm-row" style={{ gap: 4 }}>
        <span className="adm-muted">組織</span>
        <select
          className="adm-input"
          style={{ width: 'auto', minHeight: 32 }}
          value={orgSlug}
          onChange={(e) => window.location.assign(`/app/${e.target.value}`)}
        >
          {orgs.map((o) => (
            <option key={o.slug} value={o.slug}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <nav aria-label="管理メニュー">
        {links.map((l) => (
          <a key={l.href} href={l.href} aria-current={l.match(path) ? 'page' : undefined}>
            {l.label}
          </a>
        ))}
      </nav>
      <span className="adm-top__spacer" />
      <Link className="adm-muted" href="/app/account" title="アカウント">
        {userName}
      </Link>
      <button
        className="adm-btn adm-btn--small"
        onClick={async () => {
          await apiFetch('/api/v1/auth/logout', { method: 'POST', body: {} });
          window.location.assign('/login');
        }}
      >
        ログアウト
      </button>
    </>
  );
}
