import type { Metadata } from 'next';
import { DocumentLink } from '@/components/DocumentLink';
import { PlainPage } from '@/components/PlainPage';
import { getT } from '@/i18n/server';
import './admin.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('errorPage.notFound.title') };
}

/**
 * Replaces Next's built-in 404 page, which comes with a `<style>` element without a nonce and therefore violates the
 * Content-Security-Policy (server/security-headers.ts).
 */
export default async function NotFound() {
  const { t } = await getT();
  return (
    <PlainPage>
      <h1 className="adm-h1">{t('errorPage.notFound.title')}</h1>
      <p className="adm-muted">{t('errorPage.notFound.body')}</p>
      <DocumentLink className="adm-btn" href="/app">
        {t('errorPage.notFound.toApp')}
      </DocumentLink>
    </PlainPage>
  );
}
