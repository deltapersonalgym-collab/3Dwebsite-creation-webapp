/** Title and description of a page, as search engines and shared links show them. */
import type { Page, SiteDocument } from '@mirai/site-schema';

export function pageTitle(doc: SiteDocument, page: Page): string {
  if (page.seo?.title) return page.seo.title;
  return page.slug === '' ? doc.meta.name : `${page.title}｜${doc.meta.name}`;
}

export type DescriptionSource = 'seo' | 'page' | 'generated' | 'none';

const DESCRIPTION_MAX = 120;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  // 文の区切りで切れるならそこで切る
  const cut = flat.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('．'), cut.lastIndexOf('！'));
  return stop >= max * 0.5 ? cut.slice(0, stop + 1) : `${cut.slice(0, max - 1)}…`;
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
  for (const s of page.sections) {
    if (s.type === 'hero') {
      if (s.props.subheading) parts.push(s.props.subheading);
    } else if (s.type === 'text') {
      parts.push(s.props.body);
    } else if (s.type === 'features' && s.props.items.length > 0) {
      parts.push(s.props.items.map((i) => i.title).join('、'));
    } else if (s.type === 'specs' && s.props.rows.length > 0) {
      parts.push(
        s.props.rows
          .slice(0, 4)
          .map((r) => `${r.label}：${r.value}`)
          .join('、'),
      );
    }
    if (parts.join(' ').length >= DESCRIPTION_MAX) break;
  }
  const text = parts.join(' ').trim();
  if (!text) return { text: null, source: 'none' };
  const lead = page.slug === '' ? '' : `${page.title}｜`;
  return { text: clip(`${lead}${text}`, DESCRIPTION_MAX), source: 'generated' };
}
