import { createStarterDocument } from '@mirai/site-schema';
import { cookies } from 'next/headers';
import { SiteThumb } from '@/components/SiteThumb';
import { UI_LOCALES, type UiLocale } from '@/i18n/locales';
import type { Translate } from '@/i18n/t';
import { KEPT_WORK_COOKIE } from '@/lib/kept-work';
import { can } from '@/server/authz';
import type { PlanLimitDetails } from '@/server/billing/entitlements';
import { getDb } from '@/server/db/client';
import { templateSheet } from '@/server/fonts';
import { listMyOrgs, type OrgContext } from '@/server/services/context';
import { languageLimit } from '@/server/services/sites';
import { buildTemplate, TEMPLATE_KEYS, TEMPLATE_NAMES } from '@/templates';
import { templateStill } from '@/templates/stills';
import { BLANK, Templates, type TemplateItem } from './Templates';

/** Whether this browser keeps a site that was made without an account. */
export const keepsWork = async () => (await cookies()).get(KEPT_WORK_COOKIE)?.value === '1';

/** What the browser cannot know about such a site: where it can go, and how much of it fits. */
async function roomFor(ctx: OrgContext) {
  const [languages, orgs] = await Promise.all([
    languageLimit(ctx),
    listMyOrgs(getDb(), ctx.userId),
  ]);
  return {
    languages,
    orgs: orgs
      .filter((o) => can(o.role, 'site.create'))
      .map(({ org }) => ({ slug: org.slug, name: org.name })),
  };
}

/** Starting points for a new site, each one drawn as the page it will be, in the organization's name. */
export async function TemplateGallery({
  ctx,
  orgSlug,
  orgName,
  first,
  t,
  locale,
  open,
  full = null,
  kept,
}: {
  ctx: OrgContext;
  orgSlug: string;
  orgName: string;
  /** The first site of an organization usually carries its name. */
  first: boolean;
  t: Translate;
  locale: UiLocale;
  /** Template to open at once, from the address. */
  open: string | null;
  full?: PlanLimitDetails | null;
  /** The answer of keepsWork() */
  kept: boolean;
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
        orgId={ctx.orgId}
        orgSlug={orgSlug}
        items={items}
        orgName={orgName}
        first={first}
        lang={locale}
        open={open}
        full={full}
        kept={kept ? await roomFor(ctx) : null}
      />
    </>
  );
}
