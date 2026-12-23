'use client';

import { useLocale, useT } from '@/i18n/client';
import type { Messages } from '@/i18n/messages';
import type { Check } from './types';

type CheckCode = keyof Messages['publish']['check'];
type PubErrorCode = keyof Messages['publish']['pubError'];
type DomainErrorCode = keyof Messages['publish']['domainError'];

/** The codes of the checks before publishing (`publish.check`). True: the text names the page */
const CHECK_PAGE: Record<CheckCode, boolean> = {
  document_invalid: false,
  asset_missing: true,
  asset_version_missing: true,
  asset_kind: true,
  asset_rights_unknown: true,
  icon_svg_large: false,
  icon_svg_parts: false,
  seo_home_noindex: false,
  seo_nav_noindex: true,
  seo_title_long: true,
  seo_title_duplicate: true,
  seo_description_duplicate: true,
  seo_orphan_page: true,
  seo_product_specs_missing: true,
  seo_service_scope_missing: true,
  fact_missing: true,
  fact_unverified: true,
  fact_rejected: true,
  fact_mismatch: true,
  form_no_notification: true,
  form_notification_waiting: true,
  form_document_missing: true,
  form_email_missing: true,
  extension_fallback_empty: true,
  extension_not_installed: true,
  extension_inactive: true,
  extension_permission_missing: true,
  extension_block_missing: true,
  extension_block_settings: true,
};
/** Checks of a translated version, which name its language */
const TRANSLATION_CHECK = {
  translation_missing: true,
  translation_unapproved: true,
  translation_stale: true,
  translation_figure_missing: true,
  translation_figure_added: true,
  translation_glossary_keep: true,
  translation_glossary_fixed: true,
} as const;
const PUB_ERROR: Record<PubErrorCode, true> = {
  publish_forbidden: true,
  revision_missing: true,
  publish_check_failed: true,
  runtime_missing: true,
  publish_timeout: true,
  publish_build_failed: true,
  aborted: true,
  approval_outdated: true,
};
const DOMAIN_ERROR: Record<DomainErrorCode, true> = {
  dns_error: true,
  txt_not_found: true,
  points_to_private: true,
  dns_not_resolving: true,
  https_wrong_target: true,
  https_unreachable: true,
  cert_failed: true,
  cert_api_unreachable: true,
  cert_api_error: true,
  cert_pending: true,
  cert_timeout: true,
};
const known = <K extends string>(map: Record<K, unknown>, code: string): code is K =>
  Object.hasOwn(map, code);

/**
 * The server explains problems in Japanese sentences with all the details. Screens in other languages show the text
 * that belongs to the code instead, and the sentence of the server only for codes (or pages) they do not know.
 */
export function useServerText() {
  const t = useT();
  const ja = useLocale() === 'ja';
  return {
    check: (c: Check, page: string | undefined) => {
      if (!ja && known(TRANSLATION_CHECK, c.code)) {
        const lang = /^translation:(ja|en|ko)/.exec(c.target ?? '')?.[1] as
          | 'ja'
          | 'en'
          | 'ko'
          | undefined;
        return lang
          ? t(`publish.translation.${c.code}`, { lang: t(`publish.translation.lang.${lang}`) })
          : c.message;
      }
      if (ja || !known(CHECK_PAGE, c.code)) return c.message;
      if (CHECK_PAGE[c.code] && !page) return c.message;
      return t(`publish.check.${c.code}`, { page });
    },
    pubError: (e: { code: string; message: string }) =>
      ja || !known(PUB_ERROR, e.code) ? e.message : t(`publish.pubError.${e.code}`),
    domainError: (e: { code: string; message: string }) =>
      ja || !known(DOMAIN_ERROR, e.code) ? e.message : t(`publish.domainError.${e.code}`),
  };
}
