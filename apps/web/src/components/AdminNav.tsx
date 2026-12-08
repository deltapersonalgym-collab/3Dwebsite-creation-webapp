'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { LOGO_SRC, PRODUCT_NAME } from '@/lib/brand';
import { Icon, type IconName } from './Icon';
import { LanguageSwitcher } from './LanguageSwitcher';

interface NavLink {
  href: string;
  label: string;
  icon: IconName;
  match: (p: string) => boolean;
  count?: number;
}

/**
 * 管理画面の共通シェル。日々の制作（サイト・素材）と、組織の管理（承認・メンバー・監査・設定・契約・問い合わせ・拡張の開発）を
 * 分けて並べる。制作スタジオ（/sites/<id>）ではナビゲーションを隠し、キャンバスに面積を割く。
 */
export function AdminShell({
  orgSlug,
  orgs,
  userName,
  canViewAudit = false,
  pendingReviews = 0,
  banner,
  children,
}: {
  orgSlug: string;
  orgs: { slug: string; name: string }[];
  userName: string;
  /** 監査履歴を見られる（所有者・管理者） */
  canViewAudit?: boolean;
  /** 承認待ちの件数（M09） */
  pendingReviews?: number;
  banner?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const base = `/app/${orgSlug}`;
  const studio = /^\/app\/[^/]+\/sites\/[^/]+\/?$/.test(path);
  const work: NavLink[] = [
    {
      href: base,
      label: t('nav.sites'),
      icon: 'sites',
      match: (p) => p === base || p.startsWith(`${base}/sites`),
    },
    {
      href: `${base}/assets`,
      label: t('nav.assets'),
      icon: 'assets',
      match: (p) => p.startsWith(`${base}/assets`),
    },
  ];
  const admin: NavLink[] = [
    {
      href: `${base}/reviews`,
      label: t('nav.reviews'),
      icon: 'reviews',
      count: pendingReviews,
      match: (p) => p.startsWith(`${base}/reviews`),
    },
    {
      href: `${base}/members`,
      label: t('nav.members'),
      icon: 'members',
      match: (p) => p.startsWith(`${base}/members`),
    },
    ...(canViewAudit
      ? [
          {
            href: `${base}/audit`,
            label: t('nav.audit'),
            icon: 'audit' as const,
            match: (p: string) => p.startsWith(`${base}/audit`),
          },
        ]
      : []),
    {
      href: `${base}/settings`,
      label: t('nav.settings'),
      icon: 'settings',
      match: (p) => p.startsWith(`${base}/settings`),
    },
    {
      href: `${base}/billing`,
      label: t('nav.billing'),
      icon: 'billing',
      match: (p) => p.startsWith(`${base}/billing`),
    },
    {
      href: `${base}/support`,
      label: t('nav.support'),
      icon: 'support',
      match: (p) => p.startsWith(`${base}/support`),
    },
    {
      href: `${base}/extensions`,
      label: t('nav.developers'),
      icon: 'developers',
      match: (p) => p.startsWith(`${base}/extensions`),
    },
  ];
  const links = (list: NavLink[]) =>
    list.map((l) => (
      <a key={l.href} href={l.href} aria-current={l.match(path) ? 'page' : undefined}>
        <Icon name={l.icon} size={17} />
        <span>{l.label}</span>
        {!!l.count && (
          <span className="adm-side__count" aria-label={t('nav.reviewsCount', { count: l.count })}>
            {l.count}
          </span>
        )}
      </a>
    ));
  return (
    <div className="adm" data-mode={studio ? 'studio' : 'page'}>
      <div className="adm-mobilebar">
        <button
          type="button"
          className="adm-btn adm-btn--ghost adm-btn--icon"
          aria-label={t('nav.openMenu')}
          aria-expanded={open}
          aria-controls="adm-side"
          onClick={() => setOpen(true)}
        >
          <Icon name="menu" />
        </button>
        <Link href="/app" aria-label={PRODUCT_NAME}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO_SRC} alt={PRODUCT_NAME} width={60} height={20} />
        </Link>
      </div>
      {open && <div className="adm-scrim" onClick={() => setOpen(false)} />}
      <aside className="adm-side" id="adm-side" data-open={open}>
        <Link className="adm-side__brand" href="/app" aria-label={PRODUCT_NAME}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO_SRC} alt={PRODUCT_NAME} width={66} height={22} />
        </Link>
        <label className="adm-side__org">
          <span className="vx-visually-hidden">{t('nav.switchOrg')}</span>
          <select
            className="adm-input"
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
        <div className="adm-side__group" id="nav-work">
          {t('nav.workspace')}
        </div>
        <nav aria-labelledby="nav-work" aria-label={t('nav.mainMenu')}>
          {links(work)}
        </nav>
        <div className="adm-side__group" id="nav-admin">
          {t('nav.admin')}
        </div>
        <nav aria-label={t('nav.adminMenu')}>{links(admin)}</nav>
        <div className="adm-side__foot">
          <LanguageSwitcher compact />
          <div className="adm-side__user">
            <Link href="/app/account" title={t('auth.account')}>
              {userName}
            </Link>
            <button
              type="button"
              className="adm-btn adm-btn--small"
              onClick={async () => {
                await apiFetch('/api/v1/auth/logout', { method: 'POST', body: {} });
                window.location.assign('/login');
              }}
            >
              {t('auth.logout')}
            </button>
          </div>
        </div>
      </aside>
      {banner}
      {children}
    </div>
  );
}
