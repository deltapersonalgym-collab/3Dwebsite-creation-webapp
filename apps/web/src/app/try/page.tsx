import { SITE_LANGS } from '@mirai/site-schema';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { newWork } from '@/app/app/[orgSlug]/sites/[siteId]/studio/demo/work';
import { UI_LOCALES, type UiLocale } from '@/i18n/locales';
import { getT } from '@/i18n/server';
import { KEPT_WORK_COOKIE } from '@/lib/kept-work';
import { hasAi } from '@/server/config';
import { readAuthCookie } from '@/server/http';
import { textsFor } from '@/server/texts';
import { buildTemplate, TEMPLATE_KEYS, TEMPLATE_NAMES } from '@/templates';
import { Try } from './Try';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('demo.title'), robots: { index: false } };
}

/**
 * The studio without an account. Everything the visitor does stays in their browser: this page asks
 * no database, and the studio sends no request while they work.
 */
export default async function TryPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string | string[]; lang?: string | string[] }>;
}) {
  const [asked, { t, locale }, jar, session] = await Promise.all([
    searchParams,
    getT(),
    cookies(),
    readAuthCookie('session'),
  ]);
  const template = TEMPLATE_KEYS.find((k) => k === asked.template);
  const lang = SITE_LANGS.find((l) => l === asked.lang) ?? locale;
  const key = template ?? 'launch';
  return (
    <Try
      fresh={newWork({
        template: key,
        lang,
        document: buildTemplate(key, { name: textsFor(lang).demo.siteName, lang }),
        summary: t('demo.revision.created'),
      })}
      ai={hasAi()}
      asked={template ?? null}
      kept={jar.get(KEPT_WORK_COOKIE)?.value === '1'}
      // Whether it still counts is for the workspace to find out
      signedIn={!!session}
      templates={TEMPLATE_KEYS.map((k) => ({
        key: k,
        name: Object.fromEntries(UI_LOCALES.map((l, i) => [l, TEMPLATE_NAMES[k][i]!])) as Record<
          UiLocale,
          string
        >,
      }))}
    />
  );
}
