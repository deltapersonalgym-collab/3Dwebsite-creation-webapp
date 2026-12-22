import { createStarterDocument } from '@mirai/site-schema';
import { SiteThumb } from '@/components/SiteThumb';
import { UI_LOCALES, type UiLocale } from '@/i18n/locales';
import type { Translate } from '@/i18n/t';
import type { PlanLimitDetails } from '@/server/billing/entitlements';
import { templateSheet } from '@/server/fonts';
import { buildTemplate, TEMPLATE_KEYS, TEMPLATE_NAMES } from '@/templates';
import { templateStill } from '@/templates/stills';
import { BLANK, Templates, type TemplateItem } from './Templates';

/** Starting points for a new site, each one drawn as the page it will be, in the organization's name. */
export async function TemplateGallery({
  orgId,
  orgSlug,
  orgName,
  first,
  t,
  locale,
  open,
  full = null,
}: {
  orgId: string;
  orgSlug: string;
  orgName: string;
  /** The first site of an organization usually carries its name. */
  first: boolean;
  t: Translate;
  locale: UiLocale;
  /** Template to open at once, from the address. */
  open: string | null;
  full?: PlanLimitDetails | null;
}) {
  const site = { name: orgName, lang: locale };
  const typefaces = await templateSheet(locale, 'all');
  const items: TemplateItem[] = TEMPLATE_KEYS.map((key) => ({
    key,
    name: TEMPLATE_NAMES[key][UI_LOCALES.indexOf(locale)]!,
    thumb: (
      <SiteThumb
        doc={buildTemplate(key, site)}
        stills={() => ({ wide: templateStill(key, 'wide') })}
        typeset={typefaces !== undefined}
      />
    ),
  }));
  items.push({
    key: BLANK,
    name: t('sites.create.blank'),
    thumb: <SiteThumb doc={createStarterDocument(site)} />,
  });
  return (
    <>
      {typefaces && <link rel="stylesheet" href={typefaces} />}
      <Templates
        orgId={orgId}
        orgSlug={orgSlug}
        items={items}
        orgName={orgName}
        first={first}
        lang={locale}
        open={open}
        full={full}
      />
    </>
  );
}
