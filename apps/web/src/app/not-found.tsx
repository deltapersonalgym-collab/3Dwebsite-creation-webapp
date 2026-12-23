import type { Metadata } from 'next';
import { DocumentLink } from '@/components/DocumentLink';
import { MessagePage } from '@/components/MessagePage';
import { getT } from '@/i18n/server';
import { readAuthCookie } from '@/server/http';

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
  // Somebody with an account may be looking at a page of an organization that they left. A visitor just goes on
  const known = !!(await readAuthCookie('session'));
  return (
    <MessagePage
      picture
      title={t('errorPage.notFound.title')}
      text={t(known ? 'errorPage.notFound.body' : 'errorPage.notFound.visitor')}
    >
      <DocumentLink className="msg__action" href={known ? '/app' : '/'}>
        {t(known ? 'errorPage.notFound.toApp' : 'errorPage.notFound.toFront')}
      </DocumentLink>
    </MessagePage>
  );
}
