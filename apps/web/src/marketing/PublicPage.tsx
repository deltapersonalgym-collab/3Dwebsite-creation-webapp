import type { ReactNode } from 'react';
import { preload } from 'react-dom';
import { Logo } from '@/components/Brand';
import { Icon } from '@/components/Icon';
import { PRODUCT_NAME } from '@/lib/brand';
import { languageLinks } from '@/lib/public-pages';
import { readAuthCookie } from '@/server/http';
import { HEADLINE_FONTS } from './headline-fonts';
import { HeaderTone } from './HeaderTone';
import { LanguageMenu } from './LanguageMenu';
import type { Place } from './place';
import { textsOf } from './texts';
import './headline-fonts.css';
import './marketing.css';

/**
 * Header and footer of the public pages. All links between them load a new document: the pages with
 * 3D have another security policy than the others (server/security-headers.ts).
 */
export async function PublicPage({
  place,
  over = false,
  children,
}: {
  place: Place;
  /** The page starts with a view that fills the window, and the header lies on it. */
  over?: boolean;
  children: ReactNode;
}) {
  const { locale, path, href } = place;
  const { header, footer } = textsOf(locale);
  // Whether the login is still good is for the workspace to find out
  const known = !!(await readAuthCookie('session'));
  preload(HEADLINE_FONTS[locale].url, {
    as: 'font',
    type: 'font/woff2',
    crossOrigin: 'anonymous',
  });
  const pages = [
    { href: path === '/' ? '#templates' : `${href('/')}#templates`, label: header.templates },
    { href: href('/pricing'), label: header.pricing, current: path === '/pricing' },
  ];
  const start = known
    ? { href: '/app', label: header.workspace }
    : { href: href('/signup'), label: header.start };
  const links = pages.map((p) => (
    <a key={p.href} href={p.href} aria-current={p.current ? 'page' : undefined}>
      {p.label}
    </a>
  ));
  return (
    <div className="mk" data-over={over ? '' : undefined}>
      <a className="mk-skip" href="#content">
        {header.skip}
      </a>
      <header className="mk-top">
        <div className="mk-top__in">
          <a className="mk-top__logo" href={href('/')} aria-label={header.home}>
            <Logo height={20} aria-hidden />
          </a>
          <nav className="mk-top__pages" aria-label={header.pages}>
            {links}
          </nav>
          <div className="mk-top__side">
            <LanguageMenu label={header.language} current={locale} links={languageLinks(path)}>
              <Icon name="language" size={16} />
            </LanguageMenu>
            {!known && (
              <a className="mk-top__login" href={href('/login')}>
                {header.login}
              </a>
            )}
            <a className="mk-button mk-button--main mk-button--small" href={start.href}>
              {start.label}
            </a>
            <details className="mk-top__menu">
              <summary>
                <Icon name="menu" size={20} />
                <span className="vx-visually-hidden">{header.menu}</span>
              </summary>
              <nav aria-label={header.menu}>
                {links}
                {!known && <a href={href('/login')}>{header.login}</a>}
              </nav>
            </details>
          </div>
        </div>
      </header>
      {over && <HeaderTone />}
      <main id="content" tabIndex={-1}>
        {children}
      </main>
      <footer className="mk-foot">
        <div className="mk-foot__in">
          <a href={href('/')} aria-label={header.home}>
            <Logo height={18} aria-hidden />
          </a>
          <nav aria-label={header.pages}>
            {links}
            <a href={href('/enterprise')}>{footer.enterprise}</a>
            <a href={href('/terms')}>{footer.terms}</a>
            <a href={href('/privacy')}>{footer.privacy}</a>
            <a href={href('/legal')}>{footer.legal}</a>
          </nav>
          <p>
            © {new Date().getFullYear()} {PRODUCT_NAME}
          </p>
        </div>
      </footer>
    </div>
  );
}
