import {
  applyOps,
  localizeDocument,
  sourceHash,
  translatableFields,
  translationStates,
  type SiteDocument,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc as lightingMakerFixture } from '../ai/fixtures';
import { publishedForms, validateSubmission } from '../forms/definition';
import { translationChecks } from './checks';
import { renderPublishedPage } from './render';
import { sitemapXml } from './seo';
import type { PublicationManifest } from '../db/schema';

const runtime = { script: '/_m/r/site.js', styles: [], vendorBase: '/_m/r/vendor/x/' };
const assets = { url: () => null, illustrative: () => false };

/** 韓国語の訳をすべて付けた文書（承認済み） */
function withKorean(publish: boolean): SiteDocument {
  const base = lightingMakerFixture();
  base.meta.languages = [{ lang: 'ko', publish }];
  const entries = Object.fromEntries(
    translatableFields(base).map((f) => [
      f.key,
      {
        v: Array.isArray(f.value) ? f.value.map((x) => `KO:${x}`) : `KO:${f.value}`,
        s: 'approved' as const,
        h: sourceHash(f.value),
      },
    ]),
  );
  return applyOps(base, [{ op: 'set_translations', lang: 'ko', entries }]).document;
}

describe('多言語の公開', () => {
  it('韓国語版のページ：html の lang・hreflang・og:locale・言語の切り替え・同じ言語のリンク・フォームの送信先', () => {
    const doc = withKorean(true);
    const ko = localizeDocument(doc, 'ko');
    const page =
      ko.pages.find((p) => p.sections.some((s) => s.type === 'contact_form')) ?? ko.pages[0]!;
    const html = renderPublishedPage({
      doc: ko,
      page,
      assets,
      runtime,
      lang: 'ko',
      publishedLangs: ['ja', 'ko'],
    });
    expect(html.startsWith('<!DOCTYPE html><html lang="ko"')).toBe(true);
    expect(html).toContain('hreflang="ja"');
    expect(html).toContain('hreflang="ko"');
    expect(html).toContain('hreflang="x-default"');
    expect(html).toContain('<meta property="og:locale" content="ko_KR">');
    expect(html).toContain('lang="ko"');
    expect(html).toContain('본문으로 이동');
    // ナビゲーションは同じ言語の URL（/ko/…）
    expect(html).toMatch(/href="\/ko(\/[a-z0-9-]+)?"/);
    if (page.sections.some((s) => s.type === 'contact_form')) expect(html).toContain('?l=ko');
    expect(html).not.toContain('本文へ移動');
  });

  it('既定の言語だけのサイトは従来どおり（hreflang・言語の切り替えなし）', () => {
    const doc = lightingMakerFixture();
    const html = renderPublishedPage({ doc, page: doc.pages[0]!, assets, runtime });
    expect(html.startsWith('<!DOCTYPE html><html lang="ja"')).toBe(true);
    expect(html).not.toContain('hreflang');
    expect(html).not.toContain('site-langs');
  });

  it('サイトマップ：各 URL に同じページの各言語版を添える', () => {
    const manifest = {
      pages: {
        '': { pageId: 'p1', lang: 'ja', alternates: { ja: '', ko: 'ko' } },
        ko: { pageId: 'p1', lang: 'ko', alternates: { ja: '', ko: 'ko' } },
      },
      builtAt: '2026-12-08T00:00:00.000Z',
    } as unknown as PublicationManifest;
    const xml = sitemapXml(manifest, 'https://example.com');
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(xml).toContain('<loc>https://example.com/ko</loc>');
    expect(xml).toContain('hreflang="ko" href="https://example.com/ko"');
    expect(xml).toContain('hreflang="ja" href="https://example.com/"');
  });

  it('公開前の検査：訳のない項目・未確認の訳は公開しない', () => {
    const doc = lightingMakerFixture();
    doc.meta.languages = [{ lang: 'ko', publish: true }];
    expect(translationChecks(doc).map((c) => [c.level, c.code])).toEqual([
      ['error', 'translation_missing'],
    ]);
    const full = withKorean(true);
    expect(translationChecks(full).filter((c) => c.level === 'error')).toEqual([]);
    // 未公開の言語は検査しない
    expect(translationChecks(withKorean(false))).toEqual([]);
  });

  it('publishes a language that leaves a text out, or has one of its own', () => {
    const start = withKorean(true);
    const page = start.pages[0]!;
    const hero = page.sections[0]!;
    if (hero.type !== 'hero') throw new Error('the fixture starts with a hero');
    const at = (field: string) => `section:${hero.id}.props.${field}`;
    const entry = (v: string, source: string) => ({
      v,
      s: 'approved' as const,
      h: sourceHash(source),
    });
    const doc = applyOps(start, [
      {
        op: 'update_section',
        pageId: page.id,
        sectionId: hero.id,
        changes: { props: { subheading: '1998年創業', eyebrow: '' } },
      },
      {
        op: 'set_translations',
        lang: 'ko',
        entries: {
          [at('subheading')]: entry('', '1998年創業'),
          [at('eyebrow')]: entry('한국어판에만 있는 말', ''),
        },
      },
    ]).document;
    // Neither a missing translation nor a figure that got lost
    expect(translationChecks(doc).filter((c) => c.level === 'error')).toEqual([]);
    expect(translationChecks(doc).filter((c) => c.target?.includes(hero.id))).toEqual([]);
    const html = (lang: 'ja' | 'ko') => {
      const shown = localizeDocument(doc, lang);
      return renderPublishedPage({ doc: shown, page: shown.pages[0]!, assets, runtime, lang });
    };
    expect(html('ja')).toContain('1998年創業');
    expect(html('ja')).not.toContain('한국어판에만');
    expect(html('ko')).not.toContain('1998');
    expect(html('ko')).toContain('한국어판에만 있는 말');
  });

  it('承認は原文に結びつく（VX-A-002）：承認後に原文を変えると公開できず、確認し直すか元に戻すと公開できる', () => {
    // 日本語のサイトに韓国語版を足し、すべて承認済み
    const approved = withKorean(true);
    expect(translationChecks(approved).filter((c) => c.level === 'error')).toEqual([]);
    // 日本語の原文（見出し）を変える
    const hero = approved.pages[0]!.sections[0]!;
    const original = (hero.props as { heading: string }).heading;
    const key = `section:${hero.id}.props.heading`;
    const changed = applyOps(approved, [
      {
        op: 'update_section',
        pageId: approved.pages[0]!.id,
        sectionId: hero.id,
        changes: { props: { heading: '新しい見出し' } },
      },
    ]);
    const errors = translationChecks(changed.document).filter((c) => c.level === 'error');
    expect(errors.map((c) => c.code)).toEqual(['translation_stale']);
    // 古い訳の承認は残っているが、承認済みとしては数えない
    expect(changed.document.translations!.ko![key]!.s).toBe('approved');
    expect(translationStates(changed.document, 'ko').find((x) => x.key === key)!.state).toBe(
      'stale',
    );
    // 下書きのまま原文が変わった訳も同じく公開しない
    const draftThenChanged = structuredClone(changed.document);
    draftThenChanged.translations!.ko![key]!.s = 'draft';
    expect(
      translationChecks(draftThenChanged)
        .filter((c) => c.level === 'error')
        .map((c) => c.code),
    ).toEqual(['translation_stale']);
    // 元に戻す（取り消し）と、原文の目印が一致して承認済みに戻る
    const undone = applyOps(changed.document, changed.inverse).document;
    expect(translationChecks(undone).filter((c) => c.level === 'error')).toEqual([]);
    // 新しい原文に対して確認し直す（目印を結び直す）と公開できる
    const reviewed = applyOps(changed.document, [
      {
        op: 'set_translations',
        lang: 'ko',
        entries: { [key]: { v: '새 제목', s: 'approved', h: sourceHash('新しい見出し') } },
      },
    ]).document;
    expect(translationChecks(reviewed).filter((c) => c.level === 'error')).toEqual([]);
    // 古い目印のまま「承認済み」と送っても承認済みにはならない（直接の API でも同じ）
    const forged = applyOps(changed.document, [
      {
        op: 'set_translations',
        lang: 'ko',
        entries: { [key]: { v: '새 제목', s: 'approved', h: sourceHash(original) } },
      },
    ]).document;
    expect(translationChecks(forged).map((c) => c.code)).toContain('translation_stale');
  });

  it('フォーム：訳の項目名・選択肢・送信後の文と、その言語の誤りの文', () => {
    const doc = withKorean(true);
    const forms = publishedForms(doc, [{ lang: 'ko', doc: localizeDocument(doc, 'ko') }]);
    const form = Object.values(forms)[0];
    if (!form) return; // 固定文書にフォームがなければ省略
    expect(form.lang).toBe('ja');
    expect(form.langs?.ko?.successMessage.startsWith('KO:')).toBe(true);
    const r = validateSubmission(form, () => null, 'ko');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/입력해 주세요/);
  });
});
