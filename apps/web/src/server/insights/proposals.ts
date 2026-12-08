/**
 * 改善案（M06）。取得できたデータだけを根拠にし、根拠・期間・取得元・期待する行動を必ず示す。
 * 下書きへ適用できる案は、適用する編集操作（差分）を持つ。順位・問い合わせ数の保証はしない。
 */
import { createHash } from 'node:crypto';
import { newId, type EditOp, type Page, type SiteDocument } from '@mirai/site-schema';
import { pageDescription, pagePath } from '../publish/seo';

export type EvidenceSource = 'site_analytics' | 'search_console' | 'forms';
export const EVIDENCE_SOURCE_LABELS: Record<EvidenceSource, string> = {
  site_analytics: 'サイト内計測',
  search_console: 'Google Search Console',
  forms: 'フォームの受信',
};

export interface Evidence {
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

export interface Proposal {
  id: string;
  kind: 'search_ctr' | 'cta_missing' | 'form_fields' | 'delivery_failures' | 'search_query_gap';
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
  link: { kind: 'forms' | 'studio' | 'publish'; label: string } | null;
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

export function buildProposals(input: ProposalInput): Proposal[] {
  const { doc, period, analytics, search, forms } = input;
  const out: Proposal[] = [];
  const pages = new Map(doc.pages.map((p) => [pagePath(p.slug), p]));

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
      out.push({
        id: idOf('search_ctr', page.id, period.start, period.end),
        kind: 'search_ctr',
        title: `「${page.title}」の検索結果での見せ方を見直す`,
        pageId: page.id,
        pageTitle: page.title,
        reason: `検索結果に ${num(m.impressions)} 回表示され、平均 ${m.position.toFixed(1)} 位でしたが、クリック率は ${pct(ctr)} でした。`,
        evidence: [
          {
            label: '表示回数',
            value: num(m.impressions),
            source: 'search_console',
            simulated: search.simulated,
          },
          {
            label: 'クリック数',
            value: num(m.clicks),
            source: 'search_console',
            simulated: search.simulated,
          },
          {
            label: 'クリック率',
            value: pct(ctr),
            source: 'search_console',
            simulated: search.simulated,
          },
          {
            label: '平均掲載順位',
            value: m.position.toFixed(1),
            source: 'search_console',
            simulated: search.simulated,
          },
        ],
        period,
        expectedAction:
          '検索した人が、内容（製品名・用途・価格や仕様の有無など）を結果の一覧で判断でき、このページを開く',
        changes: [
          {
            field: 'seo.title',
            label: 'ページのタイトル（検索結果の見出し）',
            from: title,
            to: title,
            editable: true,
          },
          {
            field: 'seo.description',
            label: `説明文（現在：${desc.source === 'seo' ? '設定済み' : desc.source === 'page' ? 'ページの説明' : '本文から自動作成'}）`,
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
              seo: { ...(page.seo ?? {}), title, ...(desc.text ? { description: desc.text } : {}) },
            },
            unset: [],
          },
        ],
        link: null,
        simulated: search.simulated,
      });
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
      out.push({
        id: idOf('cta_missing', page.id, period.start, period.end),
        kind: 'cta_missing',
        title: `「${page.title}」に「${heading}」への導線を加える`,
        pageId: page.id,
        pageTitle: page.title,
        reason: `サイトの外から ${num(m.entrances)} 回このページに来ていますが、ページ内に問い合わせ・資料請求への導線がありません。`,
        evidence: [
          {
            label: '流入（このページから閲覧を始めた回数）',
            value: num(m.entrances),
            source: 'site_analytics',
            simulated: false,
          },
          { label: '閲覧数', value: num(m.pageviews), source: 'site_analytics', simulated: false },
        ],
        period,
        expectedAction: `このページを読んだ人が「${formPage.title}」へ進み、フォームを送信する`,
        changes: [
          {
            field: 'section',
            label: 'ページの最後に追加するセクション',
            from: '（なし）',
            to: `見出し「${heading}」＋ボタン「${label}」（${formPage.title}へ）`,
            editable: false,
          },
        ],
        ops: [
          {
            op: 'add_section',
            pageId: page.id,
            section: {
              id: newId('section'),
              type: 'cta',
              props: { heading, primary: { label, action: { type: 'page', pageId: formPage.id } } },
            },
          },
        ],
        link: null,
        simulated: false,
      });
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
        out.push({
          id: idOf('form_fields', s.id, period.start, period.end),
          kind: 'form_fields',
          title: `「${s.props.heading}」の入力項目を減らす`,
          pageId: page.id,
          pageTitle: page.title,
          reason: `フォームのあるページが ${num(m.pageviews)} 回見られ、送信は ${num(submissions)} 件（${pct(rate)}）でした。任意の項目が ${optional.length} 個あります。`,
          evidence: [
            {
              label: 'ページの閲覧数',
              value: num(m.pageviews),
              source: 'site_analytics',
              simulated: false,
            },
            { label: '送信数', value: num(submissions), source: 'forms', simulated: false },
            { label: '送信率', value: pct(rate), source: 'forms', simulated: false },
          ],
          period,
          expectedAction: '入力の手間を減らし、フォームを開いた人が最後まで送信する',
          changes: [
            {
              field: 'fields',
              label: '入力項目',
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
          link: null,
          simulated: false,
        });
      }
    }
  }

  // 4. 通知・CRM・資料の送信に失敗している：設定の確認（適用する差分はない）
  if (forms.failedDeliveries > 0) {
    out.push({
      id: idOf('delivery_failures', period.start, period.end),
      kind: 'delivery_failures',
      title: '届いていない通知・CRM 連携・資料の送付を確認する',
      pageId: null,
      pageTitle: null,
      reason: `期間中の送信 ${num(forms.totalDeliveries)} 件のうち ${num(forms.failedDeliveries)} 件が失敗しています。受信内容は残っていますが、担当者・CRM・申込者に届いていません。`,
      evidence: [
        {
          label: '失敗した送信',
          value: num(forms.failedDeliveries),
          source: 'forms',
          simulated: false,
        },
        {
          label: '送信の合計',
          value: num(forms.totalDeliveries),
          source: 'forms',
          simulated: false,
        },
      ],
      period,
      expectedAction: '担当者が問い合わせに漏れなく対応し、資料請求者に資料が届く',
      changes: [],
      ops: null,
      link: { kind: 'forms', label: 'フォームの受信を開く' },
      simulated: false,
    });
  }

  // 5. よく表示される検索語に答える見出し・ページがない（文章は AI 編集か手で書く）
  if (search) {
    const texts = doc.pages.map(pageText);
    const gaps = search.queries
      .filter((q) => q.impressions >= THRESHOLDS.queryImpressions)
      .filter((q) => {
        const terms = normalize(q.query).split(/\s+/).filter(Boolean);
        return !texts.some((t) => terms.every((term) => t.includes(term)));
      })
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 3);
    for (const q of gaps) {
      out.push({
        id: idOf('search_query_gap', q.query, period.start, period.end),
        kind: 'search_query_gap',
        title: `検索語「${q.query}」に答える見出しを用意する`,
        pageId: null,
        pageTitle: null,
        reason: `「${q.query}」で ${num(q.impressions)} 回表示されましたが、この言葉を含むページのタイトル・見出しがありません。`,
        evidence: [
          {
            label: '表示回数',
            value: num(q.impressions),
            source: 'search_console',
            simulated: search.simulated,
          },
          {
            label: 'クリック数',
            value: num(q.clicks),
            source: 'search_console',
            simulated: search.simulated,
          },
          {
            label: '平均掲載順位',
            value: q.position.toFixed(1),
            source: 'search_console',
            simulated: search.simulated,
          },
        ],
        period,
        expectedAction: `「${q.query}」で探している人が、答えのあるページを見つけて開く`,
        changes: [],
        ops: null,
        link: { kind: 'studio', label: '制作スタジオで見出し・セクションを追加する' },
        simulated: search.simulated,
      });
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
