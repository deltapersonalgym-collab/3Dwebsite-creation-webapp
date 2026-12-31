import { ID_PATTERN, type SiteDocument } from '@mirai/site-schema';

/** 生成に渡す事業情報（M02 の business_facts） */
export interface FactInput {
  key: string;
  category: string;
  label: string;
  value: string;
  status: 'unverified' | 'verified' | 'rejected';
}

export interface ClaimViolation {
  path: string;
  text: string;
  claim: string;
  kind: 'price' | 'proof';
}

const N = '[0-9０-９][0-9０-９,，.．]*';
const PRICE = new RegExp(
  [
    `[¥￥]\\s*${N}`,
    `(?:月額|年額|価格|料金|定価|費用|初期費用)\\s*[:：は]?\\s*${N}\\s*(?:万|千|百)?\\s*円?`,
    `${N}\\s*(?:万|千|百)?\\s*円`,
    '税込',
    '税抜',
    '無料',
    '定価',
  ].join('|'),
  'g',
);
const PROOF = new RegExp(
  [
    `(?:導入実績|実績|累計)\\s*[:：は]?\\s*${N}\\s*(?:社|件|名|人|店舗|台|施設|棟)?\\s*(?:以上|超|突破)?`,
    `${N}\\s*(?:社|件|名|人|店舗|台|施設|棟)\\s*(?:以上|超|突破|が導入|に導入|の導入|の実績|で導入|が利用)`,
    `シェア\\s*(?:No\\.?\\s*[1１]|${N}\\s*[%％])`,
    `満足度\\s*${N}\\s*[%％]`,
    'No\\.?\\s*[1１](?![0-9])',
    'ナンバーワン',
    '導入実績',
    '業界初',
    '日本初',
    '世界初',
    '受賞',
  ].join('|'),
  'gi',
);

const toHalf = (s: string) =>
  s
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.')
    .replace(/[，,]/g, '');
const numbersIn = (s: string): string[] => toHalf(s).match(/[0-9]+(?:\.[0-9]+)?/g) ?? [];

/**
 * 価格・実績の主張が、確認済みの事業情報（価格は pricing、実績は proof の項目）で裏付けられているか。
 * 数を含む主張はその数が確認済みの値にあること、数のない主張（無料・受賞・業界初など）は同じ語があること。
 */
function supported(claim: string, kind: 'price' | 'proof', verified: FactInput[]): boolean {
  const relevant = verified.filter((f) =>
    kind === 'price'
      ? f.category === 'pricing' || /価格|料金|費用/.test(f.label)
      : f.category === 'proof',
  );
  const haystack = relevant.map((f) => toHalf(`${f.label} ${f.value}`));
  // 「No.1」の 1 は数量ではないので語として照合する
  const nums = /No\.?\s*[1１]/i.test(claim) ? [] : numbersIn(claim);
  if (nums.length > 0) return nums.every((n) => haystack.some((h) => numbersIn(h).includes(n)));
  const word = toHalf(claim).replace(/\s+/g, '').toLowerCase();
  return haystack.some((h) => h.replace(/\s+/g, '').toLowerCase().includes(word));
}

/** 文章中の価格・実績の主張のうち、確認済みの事業情報で裏付けられないもの */
export function findUnsupportedClaims(
  texts: { path: string; text: string }[],
  facts: FactInput[],
): ClaimViolation[] {
  const verified = facts.filter((f) => f.status === 'verified');
  const out: ClaimViolation[] = [];
  for (const { path, text } of texts) {
    // IDs are random: "sec_4no1xk27qa" is not "No.1"
    if (ID_PATTERN.test(text)) continue;
    for (const [re, kind] of [
      [PRICE, 'price'],
      [PROOF, 'proof'],
    ] as const) {
      for (const m of text.matchAll(re)) {
        const claim = m[0].trim();
        if (!supported(claim, kind, verified)) out.push({ path, text, claim, kind });
      }
    }
  }
  return out;
}

/** 文書の文字列を パス → 値 で並べる（変わった文字列だけを検査するため） */
export function flattenTexts(doc: SiteDocument): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (v: unknown, path: string) => {
    if (typeof v === 'string') {
      // ID・URL・色・列挙値は検査しない
      if (
        /(^|\.)(id|pageId|sectionId|assetId|slug|href|address|number|type|preset|kind|purpose|name|color|primary|secondary|background|surface|text|mutedText|headingFont|bodyFont|spacing|locale|timezone|currency|schemaVersion)$/.test(
          path,
        )
      )
        return;
      out.set(path, v);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        const id = x && typeof x === 'object' && 'id' in x ? String((x as { id: unknown }).id) : i;
        walk(x, `${path}[${id}]`);
      });
      return;
    }
    if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
  };
  walk(doc, '');
  return out;
}

/** before から after で新しく書かれた・変わった文字列 */
export function changedTexts(before: SiteDocument, after: SiteDocument) {
  const a = flattenTexts(before);
  return [...flattenTexts(after)]
    .filter(([path, text]) => a.get(path) !== text)
    .map(([path, text]) => ({ path, text }));
}
