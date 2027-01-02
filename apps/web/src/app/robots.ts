import type { MetadataRoute } from 'next';
import { getConfig } from '@/server/config';

export const dynamic = 'force-dynamic';

/**
 * Only production is for search engines. Pages that should not be listed say so themselves (`noindex`),
 * which a crawler can only read when it is let in. What needs a login has nothing for it.
 */
export default function robots(): MetadataRoute.Robots {
  const { APP_ENV, APP_BASE_URL } = getConfig();
  if (APP_ENV !== 'production') return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/app/', '/ops/'] },
    sitemap: new URL('/sitemap.xml', APP_BASE_URL).href,
  };
}
