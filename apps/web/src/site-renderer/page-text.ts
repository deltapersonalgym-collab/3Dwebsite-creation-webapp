/** Title and description of a page, as search engines and shared links show them. */
import type { Page, SiteDocument } from '@mirai/site-schema';

/** Japanese has signs as wide as its letters. Between Latin or Korean words they look like a mistake. */
const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff]/;
const signsFor = (text: string) =>
  JAPANESE.test(text)
    ? { bar: '｜', comma: '、', colon: '：' }
    : { bar: ' | ', comma: ', ', colon: ': ' };

export function pageTitle(doc: SiteDocument, page: Page): string {
  if (page.seo?.title) return page.seo.title;
  const { name } = doc.meta;
  return page.slug === '' ? name : `${page.title}${signsFor(page.title + name).bar}${name}`;
}

export type DescriptionSource = 'seo' | 'page' | 'generated' | 'none';

/** What fits into two lines of a search result. Latin letters are half as wide */
const DESCRIPTION_MAX = 120;
const DESCRIPTION_MAX_LATIN = 155;
const LATIN = /^[\u0020-\u024f\u2000-\u206f\u20ac\u2122]*$/;

function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const max = LATIN.test(flat) ? DESCRIPTION_MAX_LATIN : DESCRIPTION_MAX;
  if (flat.length <= max) return flat;
  // 文の区切りで切れるならそこで切る
  const cut = flat.slice(0, max);
  const stop = Math.max(...['。', '．', '！', '. ', '! ', '? '].map((end) => cut.lastIndexOf(end)));
  if (stop >= max * 0.5) return cut.slice(0, stop + 1);
  // Not in the middle of a word, where words have spaces between them
  return `${cut.slice(0, max - 1).replace(/\s+\S{1,20}$/, '')}…`;
}

/**
 * ページの説明文。設定がなければ本文（メインビジュアルの副見出し・最初の文章・特徴・仕様）から作る。
 * 本文にない内容は足さない。
 */
export function pageDescription(
  doc: SiteDocument,
  page: Page,
): { text: string | null; source: DescriptionSource } {
  if (page.seo?.description) return { text: page.seo.description, source: 'seo' };
  if (page.description) return { text: page.description, source: 'page' };
  const parts: string[] = [];
  const list = (items: string[]) => items.join(signsFor(items.join('')).comma);
  for (const s of page.sections) {
    if (s.type === 'hero') {
      if (s.props.subheading) parts.push(s.props.subheading);
    } else if (s.type === 'text') {
      parts.push(s.props.body);
    } else if (s.type === 'features' && s.props.items.length > 0) {
      parts.push(list(s.props.items.map((i) => i.title)));
    } else if (s.type === 'specs' && s.props.rows.length > 0) {
      const rows = s.props.rows.slice(0, 4);
      const { colon } = signsFor(rows.map((r) => r.label + r.value).join(''));
      parts.push(list(rows.map((r) => `${r.label}${colon}${r.value}`)));
    }
    if (parts.join(' ').length >= DESCRIPTION_MAX_LATIN) break;
  }
  const text = parts.join(' ').trim();
  if (!text) return { text: null, source: 'none' };
  const lead = page.slug === '' ? '' : `${page.title}${signsFor(page.title + text).bar}`;
  return { text: clip(lead + text), source: 'generated' };
}
