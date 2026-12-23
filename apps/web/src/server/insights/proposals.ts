/**
 * 改善案（M06）。取得できたデータだけを根拠にし、根拠・期間・取得元・期待する行動を必ず示す。
 * 下書きへ適用できる案は、適用する編集操作（差分）を持つ。順位・問い合わせ数の保証はしない。
 */
import { createHash } from 'node:crypto';
import { newId, type EditOp, type Page, type SiteDocument } from '@mirai/site-schema';
import { changeText, linkText, metricText, suggestionText } from '@/i18n/insight-text';
import type { Params } from '@/i18n/format';
import type { Translate } from '@/i18n/t';
import type { DescriptionSource } from '@/site-renderer/page-text';
import { pageDescription, pagePath } from '../publish/seo';
import { translatorFor } from '../texts';

export type EvidenceSource = 'site_analytics' | 'search_console' | 'forms';
export const EVIDENCE_SOURCE_LABELS: Record<EvidenceSource, string> = {
  site_analytics: 'サイト内計測',
  search_console: 'Google Search Console',
  forms: 'フォームの受信',
};

export type Metric =
  | 'impressions'
  | 'clicks'
  | 'ctr'
  | 'position'
  | 'entrances'
  | 'pageviews'
  | 'formPageviews'
  | 'submissions'
  | 'submissionRate'
  | 'failedDeliveries'
  | 'deliveries';

export interface Evidence {
  metric: Metric;
  label: string;
  value: string;
  source: EvidenceSource;
  /** 模擬データ（開発・試験）。実績ではない */
  simulated: boolean;
}

export interface ProposalChange {
  /** 書き換える項目（利用者が文面を直してから適用できる） */
  field: 'seo.title' | 'seo.description' | 'section' | 'fields';
  label: string;
  from: string;
  to: string;
  editable: boolean;
}

/**
 * The texts are in Japanese, the language of the history. The screens make their own from `facts`, `metric`, `field`
 * and `link.kind` (`i18n/insight-text.ts`).
 */
export interface Proposal {
  id: string;
  kind: 'search_ctr' | 'cta_missing' | 'form_fields' | 'delivery_failures' | 'search_query_gap';
  /** The names and numbers in the texts */
  facts: Params & { description?: DescriptionSource };
  title: string;
  pageId: string | null;
  pageTitle: string | null;
  /** 根拠の説明 */
  reason: string;
  evidence: Evidence[];
  period: { start: string; end: string };
  /** 期待する行動（訪問者・運営者に起きてほしいこと） */
  expectedAction: string;
  changes: ProposalChange[];
  /** 適用できる案だけ。editable な変更は、利用者の文面で上書きしてから適用する */
  ops: EditOp[] | null;
  /** 適用の代わりに開く画面（設定の確認など） */
  link: { kind: 'forms' | 'studio'; label: string } | null;
  simulated: boolean;
}

export interface PageMetrics {
  pageviews: number;
  entrances: number;
}
export interface SearchMetrics {
  clicks: number;
  impressions: number;
  /** 平均掲載順位 */
  position: number;
}

export interface ProposalInput {
  doc: SiteDocument;
  period: { start: string; end: string };
  analytics: Map<string, PageMetrics> | null;
  search: {
    simulated: boolean;
    pages: Map<string, SearchMetrics>;
    queries: (SearchMetrics & { query: string })[];
  } | null;
  forms: {
    submissionsBySection: Map<string, number>;
    failedDeliveries: number;
    totalDeliveries: number;
  };
}

/** しきい値（少ないデータで案を出さない） */
export const THRESHOLDS = {
  ctrImpressions: 100,
  ctrMax: 0.02,
  ctrPosition: 15,
  ctaEntrances: 20,
  formViews: 50,
  formRate: 0.02,
  queryImpressions: 50,
};

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const num = (n: number) => n.toLocaleString('ja-JP');
const idOf = (...parts: string[]) =>
  createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16);

const normalize = (s: string) => s.normalize('NFKC').toLowerCase();

function pageText(p: Page): string {
  const parts = [p.title, p.seo?.title ?? '', p.description ?? ''];
  for (const s of p.sections) {
    const props = s.props as { heading?: string };
    if (props.heading) parts.push(props.heading);
  }
  return normalize(parts.join(' '));
}

function hasCallToAction(p: Page, contactPageId: string): boolean {
  return p.sections.some(
    (s) =>
      s.type === 'cta' ||
      s.type === 'contact_form' ||
      (s.type === 'hero' &&
        s.props.primaryCta?.action.type === 'page' &&
        s.props.primaryCta.action.pageId === contactPageId),
  );
}

/** The settings are read when a text is needed, not while modules load */
const t: Translate = (key, params) => translatorFor('ja')(key, params);

/** A suggestion with its texts */
function suggestion(
  p: Pick<Proposal, 'kind' | 'facts' | 'period' | 'evidence' | 'ops'> & {
    /** What makes it the same suggestion the next time */
    of: string[];
    page?: Page;
    changes?: Omit<ProposalChange, 'label'>[];
    link?: 'forms' | 'studio';
  },
): Proposal {
  const { of, page, link, changes = [], ...rest } = p;
  return {
    ...rest,
    ...suggestionText(t, p),
    id: idOf(p.kind, ...of, p.period.start, p.period.end),
    pageId: page?.id ?? null,
    pageTitle: page?.title ?? null,
    changes: changes.map((c) => ({ ...c, ...changeText(t, p, c) })),
    link: link ? { kind: link, label: linkText(t, { kind: link }) } : null,
    simulated: p.evidence.some((e) => e.simulated),
  };
}

const evidence = (
  source: EvidenceSource,
  metric: Metric,
  value: string,
  simulated = false,
): Evidence => ({ metric, label: metricText(t, { metric }), value, source, simulated });

export function buildProposals(input: ProposalInput): Proposal[] {
  const { doc, period, analytics, search, forms } = input;
  const out: Proposal[] = [];
  const pages = new Map(doc.pages.map((p) => [pagePath(p.slug), p]));
  const searched = (metric: Metric, value: string) =>
    evidence('search_console', metric, value, search?.simulated);

  // 1. 検索結果に表示されているのにクリックが少ないページ：title・説明文の見直し
  if (search) {
    for (const [path, m] of search.pages) {
      const page = pages.get(path);
      if (!page || page.seo?.noindex) continue;
      const ctr = m.impressions > 0 ? m.clicks / m.impressions : 0;
      if (
        m.impressions < THRESHOLDS.ctrImpressions ||
        ctr >= THRESHOLDS.ctrMax ||
        m.position > THRESHOLDS.ctrPosition
      )
        continue;
      const desc = pageDescription(doc, page);
      const title = page.seo?.title ?? page.title;
      out.push(
        suggestion({
          kind: 'search_ctr',
          of: [page.id],
          page,
          period,
          facts: {
            page: page.title,
            impressions: m.impressions,
            position: m.position.toFixed(1),
            ctr: pct(ctr),
            description: desc.source,
          },
          evidence: [
            searched('impressions', num(m.impressions)),
            searched('clicks', num(m.clicks)),
            searched('ctr', pct(ctr)),
            searched('position', m.position.toFixed(1)),
          ],
          changes: [
            { field: 'seo.title', from: title, to: title, editable: true },
            {
              field: 'seo.description',
              from: desc.text ?? '',
              to: desc.text ?? '',
              editable: true,
            },
          ],
          ops: [
            {
              op: 'update_page',
              pageId: page.id,
              changes: {
                seo: {
                  ...(page.seo ?? {}),
                  title,
                  ...(desc.text ? { description: desc.text } : {}),
                },
              },
              unset: [],
            },
          ],
        }),
      );
    }
  }

  // 2. 流入が多いのに、問い合わせへの導線がないページ：導線のセクションを足す
  const formPage = doc.pages.find((p) => p.sections.some((s) => s.type === 'contact_form'));
  const form = formPage?.sections.find((s) => s.type === 'contact_form');
  if (analytics && formPage && form?.type === 'contact_form') {
    for (const page of doc.pages) {
      if (page.id === formPage.id || page.seo?.noindex) continue;
      const m = analytics.get(pagePath(page.slug));
      if (!m || m.entrances < THRESHOLDS.ctaEntrances || hasCallToAction(page, formPage.id))
        continue;
      const label =
        form.props.purpose === 'document_request'
          ? '資料を請求する'
          : form.props.purpose === 'reservation'
            ? '予約する'
            : 'お問い合わせ';
      const heading = form.props.heading;
      out.push(
        suggestion({
          kind: 'cta_missing',
          of: [page.id],
          page,
          period,
          facts: {
            page: page.title,
            form: heading,
            formPage: formPage.title,
            button: label,
            entrances: m.entrances,
          },
          evidence: [
            evidence('site_analytics', 'entrances', num(m.entrances)),
            evidence('site_analytics', 'pageviews', num(m.pageviews)),
          ],
          changes: [{ field: 'section', from: '', to: '', editable: false }],
          ops: [
            {
              op: 'add_section',
              pageId: page.id,
              section: {
                id: newId('section'),
                type: 'cta',
                props: {
                  heading,
                  primary: { label, action: { type: 'page', pageId: formPage.id } },
                },
              },
            },
          ],
        }),
      );
    }
  }

  // 3. フォームのページは見られているのに送信が少ない：任意の項目を減らす
  if (analytics) {
    for (const page of doc.pages) {
      const m = analytics.get(pagePath(page.slug));
      if (!m || m.pageviews < THRESHOLDS.formViews) continue;
      for (const s of page.sections) {
        if (s.type !== 'contact_form') continue;
        const submissions = forms.submissionsBySection.get(s.id) ?? 0;
        const rate = submissions / m.pageviews;
        const optional = s.props.fields.filter((f) => !f.required && f.type !== 'email');
        if (rate >= THRESHOLDS.formRate || optional.length < 2) continue;
        const kept = s.props.fields.filter((f) => f.required || f.type === 'email');
        out.push(
          suggestion({
            kind: 'form_fields',
            of: [s.id],
            page,
            period,
            facts: {
              form: s.props.heading,
              pageviews: m.pageviews,
              submissions,
              rate: pct(rate),
              optional: optional.length,
            },
            evidence: [
              evidence('site_analytics', 'formPageviews', num(m.pageviews)),
              evidence('forms', 'submissions', num(submissions)),
              evidence('forms', 'submissionRate', pct(rate)),
            ],
            changes: [
              {
                field: 'fields',
                from: s.props.fields.map((f) => f.label).join('、'),
                to: kept.map((f) => f.label).join('、'),
                editable: false,
              },
            ],
            ops: [
              {
                op: 'update_section',
                pageId: page.id,
                sectionId: s.id,
                changes: { props: { fields: kept } },
                unset: [],
              },
            ],
          }),
        );
      }
    }
  }

  // 4. 通知・CRM・資料の送信に失敗している：設定の確認（適用する差分はない）
  if (forms.failedDeliveries > 0) {
    out.push(
      suggestion({
        kind: 'delivery_failures',
        of: [],
        period,
        facts: { total: forms.totalDeliveries, failed: forms.failedDeliveries },
        evidence: [
          evidence('forms', 'failedDeliveries', num(forms.failedDeliveries)),
          evidence('forms', 'deliveries', num(forms.totalDeliveries)),
        ],
        ops: null,
        link: 'forms',
      }),
    );
  }

  // 5. よく表示される検索語に答える見出し・ページがない（文章は AI 編集か手で書く）
  if (search) {
    const texts = doc.pages.map(pageText);
    const gaps = search.queries
      .filter((q) => q.impressions >= THRESHOLDS.queryImpressions)
      .filter((q) => {
        const terms = normalize(q.query).split(/\s+/).filter(Boolean);
        return !texts.some((text) => terms.every((term) => text.includes(term)));
      })
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 3);
    for (const q of gaps) {
      out.push(
        suggestion({
          kind: 'search_query_gap',
          of: [q.query],
          period,
          facts: { query: q.query, impressions: q.impressions },
          evidence: [
            searched('impressions', num(q.impressions)),
            searched('clicks', num(q.clicks)),
            searched('position', q.position.toFixed(1)),
          ],
          ops: null,
          link: 'studio',
        }),
      );
    }
  }
  return out;
}

/**
 * 利用者が直した文面を、適用する編集操作に反映する（search_ctr の title・説明文）。
 * @returns 文面が変わらなければ null（変える内容がない）
 */
export function withEditedText(
  p: Proposal,
  edits: { title?: string; description?: string },
): EditOp[] | null {
  if (!p.ops) return null;
  if (p.kind !== 'search_ctr') return p.ops;
  const op = p.ops[0];
  if (!op || op.op !== 'update_page') return null;
  const title = (edits.title ?? p.changes[0]!.to).trim();
  const description = (edits.description ?? p.changes[1]!.to).trim();
  if (title === p.changes[0]!.from && description === p.changes[1]!.from) return null;
  const seo = { ...((op.changes.seo as Record<string, unknown>) ?? {}) };
  if (title) seo.title = title;
  if (description) seo.description = description;
  else delete seo.description;
  return [{ ...op, changes: { seo } }];
}
