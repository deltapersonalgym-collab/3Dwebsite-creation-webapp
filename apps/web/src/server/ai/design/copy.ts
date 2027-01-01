/** The copy of one page: what the writer is told, and how the answer is read. */
import type { SiteLang } from '@mirai/site-schema';
import type { FactInput } from '../fact-guard';
import { scriptProblem } from '../p1/draft';
import { stripClaims } from '../pipeline';
import { PlanSection } from '../plan';
import { factsBlock } from '../prompts';
import type { ChatMessage } from '../provider';
import {
  LANGUAGE,
  type DesignInput,
  type Outline,
  type OutlinePage,
  type Written,
} from './outline';

const SHAPE: Record<Written, string> = {
  hero: '{"type":"hero","props":{"subheading":"…"}}',
  text: '{"type":"text","props":{"heading":"…","body":"…"}}',
  features:
    '{"type":"features","props":{"heading":"…","items":[{"title":"…","body":"…"},{"title":"…","body":"…"},{"title":"…","body":"…"}]}}',
  specs: '{"type":"specs","props":{"heading":"…","rows":[{"label":"…","value":"…"}]}}',
  cases: '{"type":"cases","props":{"heading":"…","items":[{"title":"…","summary":"…"}]}}',
  faq: '{"type":"faq","props":{"heading":"…","items":[{"question":"…","answer":"…"}]}}',
  cta: '{"type":"cta","props":{"heading":"…","body":"…"}}',
};
const LENGTH = {
  ja: {
    sub: '30〜70文字',
    heading: '4〜16文字',
    body: '40〜90文字',
    text: '100〜200文字',
  },
  en: { sub: '12〜25語', heading: '1〜6語', body: '12〜28語', text: '40〜80語' },
  ko: {
    sub: '30〜70文字',
    heading: '4〜16文字',
    body: '40〜90文字',
    text: '100〜200文字',
  },
} as const;

export function pageMessages(i: DesignInput, outline: Outline, page: OutlinePage): ChatMessage[] {
  const n = LENGTH[i.contentLocale];
  const has = (...types: Written[]) => types.some((t) => page.sections.includes(t));
  const length = [
    ...(has('hero') ? [`hero の subheading ${n.sub}`] : []),
    `heading ${n.heading}`,
    ...(has('features', 'cta') ? [`body ${n.body}`] : []),
    ...(has('text') ? [`text の body ${n.text}`] : []),
  ];
  const system = `【文章】あなたは、事業者のWebサイトの文章を書く編集者です。決まったページの構成に沿って、1ページ分の文章を書きます。

書き方：
- 出力は JSON だけ。前置き・説明・コードブロックは付けない。
- sections は「${page.sections.join(', ')}」をこの順にすべて書く。
- 依頼文と事業情報にある具体的な言葉（商品・場所・時間・こだわり）を使う。
- 依頼文と事業情報にない数・価格・住所・電話番号・日付・人名・商品名・実績・受賞は書かない。足りなければ、その話題に触れない。
- 短く言い切る。「革新的」「シームレス」「次世代」「〜を実現します」「最高の」「ワンランク上」「お気軽に」のような、どの会社でも言える言葉は使わない。絵文字・記号の飾りも使わない。
- 見出しは会社名だけにしない。同じ内容を別の部品で繰り返さない。
- 長さの目安：${length.join('、')}
${has('hero') && !page.home ? `- hero の見出しは「${page.title}」に決まっている。subheading だけを書く\n` : ''}${has('features') ? '- features の items は3〜4件。title は商品名やサービス名など、物の名前に近い短い言葉\n' : ''}${has('specs') ? '- specs の rows は、依頼文か事業情報に書かれている事実だけ。1つもなければ specs は書かない\n' : ''}${has('faq') ? '- faq は3件。答えに、書かれていない数や約束を入れない\n' : ''}
出力形式：
{"description":"検索結果に出る説明（1文）","sections":[${page.sections.map((s) => SHAPE[s]).join(',')}]}`;
  const user = `### 依頼
${i.brief}

### 事業情報
${factsBlock(i.facts)}

### サイト
名前：${outline.siteName}
ページ：${[...outline.pages.filter((p) => !p.form).map((p) => p.title), outline.contact.title].join('、')}
訪問者にしてほしいこと：${outline.contact.button}
トップの見出し（決定済み。同じ言葉を繰り返さない）：${outline.headline}

### このページ
${page.title}${page.home ? '（トップ）' : ''}
伝えること：${page.about || outline.siteName}${page.form ? '\n申し込みのフォームは、この部品の上にもうある。フォームのことは書かない' : ''}

### 言語
サイトの文章：${LANGUAGE[i.contentLocale]}。初めからその言語で書いたように自然に書く。店名・商品名・数・単位は依頼文のまま。`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** The words of a text that say something by themselves: numbers, names and terms. */
const termsOf = (text: string): string[] =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?<=\d),(?=\d)/g, '')
    .match(
      /\d+(?:\.\d+)?|[a-z]{4,}|[\u30a1-\u30fa\u30fc]{2,}|[\u3005\u3400-\u9fff]|[\uac00-\ud7a3]{2,}/g,
    ) ?? [];
/** A table states facts, so each of its values has to come from what the person wrote. */
export function stated(value: string, source: string): boolean {
  const known = new Set(termsOf(source));
  const korean = [...known].filter((t) => /[\uac00-\ud7a3]/.test(t)).map((t) => t.slice(0, 2));
  const knows = (t: string) => known.has(t) || korean.includes(t.slice(0, 2));
  const terms = termsOf(value);
  const numbers = terms.filter((t) => /^\d/.test(t));
  return numbers.every(knows) && terms.filter(knows).length * 2 >= Math.max(terms.length, 1);
}

/** What a text says besides the heading above it. */
export function beyond(text: string, heading: string): string {
  const bare = (s: string) => s.replace(/[\s。、．，.,!！?？]/g, '').toLowerCase();
  const rest = text
    .trim()
    .split(/(?<=[。．！？!?]|[.](?=\s))\s*/)
    .filter((s) => bare(s) && bare(s) !== bare(heading));
  return rest.join(/[。！？]/.test(text) ? '' : ' ');
}

export interface PageCopy {
  description?: string;
  /** What the writer made up for a table, so that the person can fill it in. */
  unknown: string[];
  /** One for each section of the outline; `null` where nothing usable came back. */
  sections: (PlanSection | null)[];
}

/**
 * Reads a page. What the server decides (where the buttons lead) is filled in. A section that cannot be used is left
 * out instead of asking for the whole page again; only a page that would be empty, or is in another language, is.
 */
export function readPage(
  raw: unknown,
  brief: string,
  page: OutlinePage,
  outline: Outline,
  facts: FactInput[],
  lang: SiteLang,
): { copy: PageCopy; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const given = Array.isArray(r.sections)
    ? (r.sections as unknown[]).filter(
        (s): s is Record<string, unknown> => !!s && typeof s === 'object',
      )
    : [];
  const used = new Set<unknown>();
  const button = { label: outline.contact.button, to: 'page:contact' };
  const other = page.home ? outline.pages.find((p) => !p.home && !p.form) : undefined;
  const problems: string[] = [];
  const unknown: string[] = [];
  const source = [brief, ...facts.map((f) => `${f.label} ${f.value}`)].join('\n');
  const sections = page.sections.map((type): PlanSection | null => {
    const found = given.find((g) => g.type === type && !used.has(g));
    // The first view of a page beside the home page is complete with its name
    const s = found ?? (type === 'hero' && !page.home ? {} : null);
    if (!s) return null;
    used.add(s);
    const props = {
      ...(s.props && typeof s.props === 'object' ? (s.props as object) : s),
    } as Record<string, unknown>;
    delete props.type;
    for (const k of ['items', 'rows'])
      if (Array.isArray(props[k])) props[k] = (props[k] as unknown[]).slice(0, 8);
    if (type === 'specs' && Array.isArray(props.rows))
      props.rows = (props.rows as { label?: unknown; value?: unknown }[]).filter((row) => {
        if (typeof row?.value !== 'string' || stated(row.value, source)) return true;
        if (typeof row.label === 'string' && row.label.trim()) unknown.push(row.label.trim());
        return false;
      });
    if (type === 'hero') {
      props.heading = page.home ? outline.headline : page.title;
      const more = [props.subheading, r.description].flatMap((t) =>
        typeof t === 'string' ? [beyond(t, props.heading as string)] : [],
      );
      props.subheading = more.find(Boolean) || undefined;
      props.primaryCta = button;
      if (other) props.secondaryCta = { label: other.title, to: `page:${other.key}` };
      else delete props.secondaryCta;
      delete props.eyebrow;
    }
    if (type === 'cta') {
      props.primary = button;
      delete props.secondary;
    }
    const clean = stripClaims({ type, props }, facts);
    const parsed = PlanSection.safeParse(clean.value);
    if (!parsed.success || clean.remaining.length) {
      problems.push(
        ...clean.remaining.map((v) => `依頼文にない「${v.claim}」を ${type} から除いてください`),
        ...(parsed.success
          ? []
          : parsed.error.issues
              .slice(0, 3)
              .map((e) => `${type} の ${e.path.join('.')}: ${e.message}`)),
      );
      return null;
    }
    return parsed.data;
  });
  // The headline comes from the outline, so it says nothing about the language of this answer
  const headings = sections
    .map((s) => (s && s.type !== 'hero' ? ((s.props as { heading?: string }).heading ?? '') : ''))
    .join(' ');
  const wrong = scriptProblem(lang, headings);
  const needed = page.home ? 3 : 1;
  const missing = page.sections.filter((_, i) => !sections[i]);
  if (page.home && !sections[0]) problems.push('hero を書いてください');
  const enough =
    (!page.home || !!sections[0]) &&
    sections.filter((s) => s && (page.home || s.type !== 'hero')).length >=
      Math.min(needed, page.sections.length);
  if (!enough) problems.push(`足りない部品を書いてください：${missing.join(', ')}`);
  if (wrong) problems.push(wrong);
  return {
    copy: {
      ...(typeof r.description === 'string' && r.description.trim()
        ? { description: r.description.trim().slice(0, 200) }
        : {}),
      unknown,
      sections,
    },
    problems: enough && !wrong ? [] : problems,
  };
}
