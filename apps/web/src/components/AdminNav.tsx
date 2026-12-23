'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { PRODUCT_NAME } from '@/lib/brand';
import { Logo } from './Brand';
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
 * The frame around every workspace screen. Daily work (sites, assets) comes first, running the
 * organization below it. The studio (/sites/<id>) hides the navigation to give the canvas the room.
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
  /** Owners and administrators can read the audit log */
  canViewAudit?: boolean;
  /** Changes waiting for this organization's approval */
  pendingReviews?: number;
  banner?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  // The router shows a page one comes back to as it was when it was left. What it lists may have
  // changed since, often by what was done on the page in between
  const router = useRouter();
  const wentBack = useRef(false);
  useEffect(() => {
    const back = () => void (wentBack.current = true);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  useEffect(() => {
    if (!wentBack.current) return;
    wentBack.current = false;
    router.refresh();
  }, [path, router]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const base = `/app/${orgSlug}`;
  const studio = /^\/app\/[^/]+\/sites\/[^/]+\/?$/.test(path);
  const work: NavLink[] = [
    {
      href: base,
      label: t('nav.sites'),
      icon: 'sites',
      match: (p) => p === base || p === `${base}/new` || p.startsWith(`${base}/sites`),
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
      <Link key={l.href} href={l.href} aria-current={l.match(path) ? 'page' : undefined}>
        <Icon name={l.icon} size={16} />
        <span>{l.label}</span>
        {!!l.count && (
          <span className="adm-side__count" aria-label={t('nav.reviewsCount', { count: l.count })}>
            {l.count}
          </span>
        )}
      </Link>
    ));
  return (
    <div className="adm" data-mode={studio ? 'studio' : 'page'}>
      <header className="adm-mobilebar">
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
          <Logo height={18} aria-hidden="true" />
        </Link>
      </header>
      {open && <div className="adm-scrim" onClick={() => setOpen(false)} />}
      <aside className="adm-side" id="adm-side" data-open={open}>
        <Link className="adm-side__brand" href="/app" aria-label={PRODUCT_NAME}>
          <Logo height={18} aria-hidden="true" />
        </Link>
        <label className="adm-side__org">
          <span className="vx-visually-hidden">{t('nav.switchOrg')}</span>
          <select
            value={orgSlug}
            onChange={(e) => window.location.assign(`/app/${e.target.value}`)}
          >
            {orgs.map((o) => (
              <option key={o.slug} value={o.slug}>
                {o.name}
              </option>
            ))}
          </select>
          <Icon name="chevronDown" size={14} />
        </label>
        <nav aria-label={t('nav.mainMenu')}>{links(work)}</nav>
        <div className="adm-side__group">{t('nav.admin')}</div>
        <nav aria-label={t('nav.adminMenu')}>{links(admin)}</nav>
        <div className="adm-side__foot">
          <LanguageSwitcher compact />
          <div className="adm-side__user">
            <Link href="/app/account" title={t('auth.account')}>
              {userName}
            </Link>
            <button
              type="button"
              className="adm-btn adm-btn--ghost adm-btn--small adm-btn--icon"
              aria-label={t('auth.logout')}
              title={t('auth.logout')}
              onClick={async () => {
                await apiFetch('/api/v1/auth/logout', { method: 'POST', body: {} });
                window.location.assign('/login');
              }}
            >
              <Icon name="logout" size={16} />
            </button>
          </div>
        </div>
      </aside>
      {banner}
      {children}
    </div>
  );
}
