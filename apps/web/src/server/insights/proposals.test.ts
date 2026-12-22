import { applyOps, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { changeText, linkText, metricText, suggestionText } from '@/i18n/insight-text';
import { UI_LOCALES } from '@/i18n/locales';
import { messagesFor } from '@/i18n/messages';
import { createTranslator } from '@/i18n/t';
import { editFixtureDoc } from '../ai/fixtures';
import { classifySource } from '../analytics/collect';
import { buildProposals, withEditedText, type ProposalInput } from './proposals';

const period = { start: '2026-11-11', end: '2026-12-08' };

/** トップ・製品・資料請求に、導線のない「会社概要」と任意の項目の多いフォームを足した設計 */
function doc(): SiteDocument {
  const d = editFixtureDoc();
  d.pages.push({
    id: 'pg_comp000001',
    slug: 'company',
    title: '会社概要',
    kind: 'about',
    sections: [
      { id: 'sec_comp000001', type: 'text', props: { body: '1998年創業の照明メーカーです。' } },
    ],
  } as SiteDocument['pages'][number]);
  const form = d.pages.find((p) => p.slug === 'contact')!.sections[0]!;
  if (form.type === 'contact_form') {
    form.props.fields.push(
      { id: 'fld_comp000001', name: 'company', label: '会社名', type: 'text', required: false },
      { id: 'fld_tel0000001', name: 'tel', label: '電話番号', type: 'tel', required: false },
      { id: 'fld_note000001', name: 'note', label: 'ご要望', type: 'textarea', required: false },
    );
  }
  return d;
}

function input(over: Partial<ProposalInput> = {}): ProposalInput {
  return {
    doc: doc(),
    period,
    analytics: null,
    search: null,
    forms: { submissionsBySection: new Map(), failedDeliveries: 0, totalDeliveries: 0 },
    ...over,
  };
}

describe('流入元の分類', () => {
  it('検索・SNS・AI・参照・広告・直接・サイト内を分け、ホスト名だけを残す', () => {
    expect(classifySource('www.google.co.jp', '')).toEqual({
      source: 'search',
      refHost: 'google.co.jp',
    });
    expect(classifySource('search.yahoo.co.jp', '')).toEqual({
      source: 'search',
      refHost: 'search.yahoo.co.jp',
    });
    expect(classifySource('www.bing.com', '')).toMatchObject({ source: 'search' });
    expect(classifySource('gemini.google.com', '')).toMatchObject({ source: 'ai' });
    expect(classifySource('chatgpt.com', '')).toMatchObject({ source: 'ai' });
    expect(classifySource('t.co', '')).toMatchObject({ source: 'social' });
    expect(classifySource('l.facebook.com', '')).toMatchObject({ source: 'social' });
    expect(classifySource('blog.example.jp', '')).toEqual({
      source: 'referral',
      refHost: 'blog.example.jp',
    });
    expect(classifySource('', 'Newsletter_2026')).toEqual({
      source: 'campaign',
      refHost: 'newsletter_2026',
    });
    expect(classifySource('www.google.com', 'mail')).toMatchObject({ source: 'campaign' });
    expect(classifySource('', '')).toEqual({ source: 'direct', refHost: '' });
    expect(classifySource('(self)', 'x')).toEqual({ source: 'internal', refHost: '' });
    expect(classifySource('<script>', '')).toEqual({ source: 'direct', refHost: '' });
  });
});

describe('改善案', () => {
  it('データがなければ案を出さない', () => {
    expect(buildProposals(input())).toEqual([]);
  });

  it('流入の多い導線のないページに、フォームのページへのボタンを足す案（根拠・期間・期待する行動つき）', () => {
    const analytics = new Map([
      ['/company', { pageviews: 80, entrances: 25 }],
      // 導線のあるページ・少ないページには出さない
      ['/', { pageviews: 300, entrances: 200 }],
      ['/ring-light', { pageviews: 10, entrances: 5 }],
    ]);
    const ps = buildProposals(input({ analytics }));
    const cta = ps.filter((p) => p.kind === 'cta_missing');
    expect(cta).toHaveLength(1);
    const p = cta[0]!;
    expect(p.pageTitle).toBe('会社概要');
    expect(p.period).toEqual(period);
    expect(p.evidence).toContainEqual({
      metric: 'entrances',
      label: '流入（このページから閲覧を始めた回数）',
      value: '25',
      source: 'site_analytics',
      simulated: false,
    });
    expect(p.expectedAction).toContain('資料請求');
    const next = applyOps(doc(), p.ops!);
    const added = next.document.pages.find((x) => x.slug === 'company')!.sections.at(-1)!;
    expect(added).toMatchObject({
      type: 'cta',
      props: {
        heading: '資料請求',
        primary: { label: '資料を請求する', action: { type: 'page', pageId: 'pg_cont000001' } },
      },
    });
  });

  it('フォームのページの送信率が低く、任意の項目が多ければ、必須とメールだけに減らす案', () => {
    const analytics = new Map([['/contact', { pageviews: 200, entrances: 40 }]]);
    const ps = buildProposals(
      input({
        analytics,
        forms: {
          submissionsBySection: new Map([['sec_form000001', 2]]),
          failedDeliveries: 0,
          totalDeliveries: 2,
        },
      }),
    );
    const p = ps.find((x) => x.kind === 'form_fields')!;
    expect(p.evidence.map((e) => [e.label, e.value, e.source])).toEqual([
      ['ページの閲覧数', '200', 'site_analytics'],
      ['送信数', '2', 'forms'],
      ['送信率', '1.0%', 'forms'],
    ]);
    const next = applyOps(doc(), p.ops!);
    const form = next.document.pages.find((x) => x.slug === 'contact')!.sections[0]!;
    expect(form.type === 'contact_form' && form.props.fields.map((f) => f.name)).toEqual([
      'name',
      'email',
    ]);

    // 送信率が十分なら出さない
    const ok = buildProposals(
      input({
        analytics,
        forms: {
          submissionsBySection: new Map([['sec_form000001', 20]]),
          failedDeliveries: 0,
          totalDeliveries: 20,
        },
      }),
    );
    expect(ok.some((x) => x.kind === 'form_fields')).toBe(false);
  });

  it('検索で表示が多くクリック率が低いページは、利用者が直した title・説明文で適用する', () => {
    const search = {
      simulated: false,
      pages: new Map([['/ring-light', { clicks: 1, impressions: 400, position: 6.2 }]]),
      queries: [],
    };
    const [p] = buildProposals(input({ search }));
    expect(p!.kind).toBe('search_ctr');
    expect(p!.evidence.find((e) => e.label === 'クリック率')!.value).toBe('0.3%');
    expect(p!.changes.map((c) => c.editable)).toEqual([true, true]);
    // 書き換えなければ適用しない
    expect(withEditedText(p!, {})).toBeNull();
    const ops = withEditedText(p!, {
      title: 'リングライト R1｜撮影・配信用の調光LEDライト',
      description: '撮影・配信向けのリングライト。消費電力24W、調光0〜100%。',
    });
    const next = applyOps(doc(), ops!);
    expect(next.document.pages.find((x) => x.slug === 'ring-light')!.seo).toMatchObject({
      title: 'リングライト R1｜撮影・配信用の調光LEDライト',
      description: '撮影・配信向けのリングライト。消費電力24W、調光0〜100%。',
    });
    // 表示が少ない・順位が低い・クリック率が十分なら出さない
    for (const m of [
      { clicks: 0, impressions: 50, position: 3 },
      { clicks: 1, impressions: 400, position: 30 },
      { clicks: 40, impressions: 400, position: 3 },
    ]) {
      const none = buildProposals(
        input({ search: { ...search, pages: new Map([['/ring-light', m]]) } }),
      );
      expect(none.some((x) => x.kind === 'search_ctr')).toBe(false);
    }
  });

  it('答える見出しのない検索語と、送信の失敗は確認の案（適用する差分なし）。模擬データは明示する', () => {
    const ps = buildProposals(
      input({
        search: {
          simulated: true,
          pages: new Map(),
          queries: [
            { query: 'リングライト 価格', clicks: 1, impressions: 120, position: 8 },
            // 見出しにある語・表示の少ない語は出さない
            { query: 'リングライト R1', clicks: 10, impressions: 300, position: 2 },
            { query: '照明 修理', clicks: 0, impressions: 10, position: 20 },
          ],
        },
        forms: { submissionsBySection: new Map(), failedDeliveries: 3, totalDeliveries: 10 },
      }),
    );
    const gap = ps.filter((p) => p.kind === 'search_query_gap');
    expect(gap.map((p) => p.title)).toEqual([
      '検索語「リングライト 価格」に答える見出しを用意する',
    ]);
    expect(gap[0]!.simulated).toBe(true);
    expect(gap[0]!.evidence.every((e) => e.simulated)).toBe(true);
    expect(gap[0]!.ops).toBeNull();
    const fail = ps.find((p) => p.kind === 'delivery_failures')!;
    expect(fail.ops).toBeNull();
    expect(fail.link?.kind).toBe('forms');
    expect(fail.reason).toContain('10 件のうち 3 件');
  });

  it('the screens word every suggestion in the language of the reader', () => {
    const all = buildProposals(
      input({
        analytics: new Map([
          ['/company', { pageviews: 1234, entrances: 25 }],
          ['/contact', { pageviews: 200, entrances: 40 }],
        ]),
        search: {
          simulated: false,
          pages: new Map([['/ring-light', { clicks: 1, impressions: 1400, position: 6.2 }]]),
          queries: [{ query: 'リングライト 価格', clicks: 1, impressions: 120, position: 8 }],
        },
        forms: { submissionsBySection: new Map(), failedDeliveries: 3, totalDeliveries: 10 },
      }),
    );
    expect(new Set(all.map((p) => p.kind)).size).toBe(5);
    for (const locale of UI_LOCALES) {
      const t = createTranslator(messagesFor(locale), locale);
      for (const p of all) {
        const { title, reason, expectedAction } = suggestionText(t, p);
        const changes = p.changes.map((c) => changeText(t, p, c));
        const texts = [
          title,
          reason,
          expectedAction,
          ...p.evidence.map((e) => metricText(t, e)),
          ...changes.map((c) => c.label),
          ...changes.filter((_, i) => p.changes[i]!.field === 'section').map((c) => c.to),
          ...(p.link ? [linkText(t, p.link)] : []),
        ];
        if (locale === 'ja') {
          expect({ title, reason, expectedAction }).toEqual({
            title: p.title,
            reason: p.reason,
            expectedAction: p.expectedAction,
          });
          expect(changes).toMatchObject(
            p.changes.map(({ label, from, to }) => ({ label, from, to })),
          );
        }
        for (const text of texts) {
          // Every name and number has found its place, and no text is missing
          expect(text).not.toMatch(/[{}]|^extend\./);
          // Outside of the words of the site itself, nothing stays in Japanese
          const own = Object.values(p.facts)
            .filter((v) => typeof v === 'string')
            .reduce((rest, v) => rest.replaceAll(String(v), ''), text);
          if (locale !== 'ja') expect(own).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
        }
      }
    }
  });
});
