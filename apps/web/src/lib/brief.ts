import { uuid } from './uuid';

/**
 * What somebody wrote to have a site made, on its way from the field where they wrote it to the studio of that site.
 * It lies in the browser, because between the two can be a sign-up, a mail to confirm and another tab.
 */
export interface Brief {
  text: string;
  /** Names the request, so that two tabs or a reload make one draft of it. */
  requestId: string;
  at: number;
}

const KEY = 'voxigon.brief';
/** A request that nobody came back for must not start by itself weeks later. */
const KEPT = 3 * 24 * 3600 * 1000;
/** Like the server (services/ai.ts). */
export const BRIEF_MAX = 2000;

const keyOf = (siteId?: string) => (siteId ? `${KEY}.${siteId}` : KEY);

/** The request kept for a site, or the one that has no site yet. */
export function readBrief(siteId?: string): Brief | null {
  try {
    const kept = JSON.parse(localStorage.getItem(keyOf(siteId)) ?? 'null') as Brief | null;
    if (typeof kept?.text !== 'string' || !kept.text || !kept.requestId) return null;
    return Date.now() - kept.at < KEPT ? kept : null;
  } catch {
    return null;
  }
}

/** False where the browser keeps nothing. */
export function keepBrief(text: string, siteId?: string): boolean {
  const brief: Brief = {
    text: text.trim().slice(0, BRIEF_MAX),
    requestId: `brief_${uuid().replace(/-/g, '')}`,
    at: Date.now(),
  };
  try {
    localStorage.setItem(keyOf(siteId), JSON.stringify(brief));
    return true;
  } catch {
    return false;
  }
}

export function dropBrief(siteId?: string): void {
  try {
    localStorage.removeItem(keyOf(siteId));
  } catch {
    // Nothing was kept
  }
}

/** Leads somebody with an account to the site they have asked for without one (app/app/page.tsx). */
export const MAKE_SITE = '/app?brief=1';

/**
 * The language of the new site: the one the request is written in, as far as its letters tell. Otherwise the one of the
 * interface, which also decides for a request in nothing but Chinese characters.
 */
export function languageOf<L extends string>(text: string, otherwise: L): L | 'ja' | 'en' | 'ko' {
  const count = (letters: RegExp) => text.match(letters)?.length ?? 0;
  const hangul = count(/\p{Script=Hangul}/gu);
  const kana = count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  if (hangul || kana) return hangul > kana ? 'ko' : 'ja';
  if (count(/\p{Script=Han}/gu)) return otherwise;
  return count(/\p{Script=Latin}+/gu) >= 3 ? 'en' : otherwise;
}
