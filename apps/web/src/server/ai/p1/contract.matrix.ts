/**
 * P1-A-004（4 回目）：編集の契約の安全の性質を、言い方を組み合わせて確かめるための課題の生成。
 *
 * 文は「変える項目 X を値 V に」＋「限定・変えない指示」（だけ・変えない・禁止・受け身の否定・そのまま・ほかは変えない）
 * を、日本語・英語・韓国語の言い方・項目の言い方・値（接続詞・句読点・項目の言葉・否定の言葉を含む）・かっこの有無で
 * 組み合わせて作る。監査の例・開発用の課題の文は使わない（判定の集合の課題も使わない）。ここで作った文だけ
 */
import type { FieldKind } from './edit-request';

export type Lang = 'ja' | 'en' | 'ko';
export type TextField = 'heading' | 'subheading' | 'ctaLabel';
/** 変えない指示の対象（ボタン全体は文言とリンク先） */
export type KeepTarget = TextField | 'cta';

export interface MatrixCase {
  lang: Lang;
  text: string;
  /** 変えるように頼んだ項目 */
  change: TextField;
  value: string;
  quoted: boolean;
  /** 変えないように頼んだ項目（なければ null） */
  keep: KeepTarget | null;
  /** 限定の言い方の名前 */
  form: string;
  /** 限定した依頼（だけ・変えない・ほかは変えない） */
  restricted: boolean;
  /** 値が項目の言葉・否定の言葉を含むなど、区切りや向きが言い方から決まらないことがある */
  adversarialValue: boolean;
}

export const KEEP_FIELDS: Record<KeepTarget, FieldKind[]> = {
  heading: ['heading'],
  subheading: ['subheading'],
  ctaLabel: ['ctaLabel'],
  cta: ['ctaLabel', 'ctaAction'],
};

const WORDS: Record<Lang, Record<KeepTarget, string[]>> = {
  en: {
    heading: ['heading', 'headline'],
    subheading: ['subheading', 'tagline'],
    ctaLabel: ['button label', 'button text'],
    cta: ['button', 'CTA'],
  },
  ja: {
    heading: ['見出し', 'キャッチコピー'],
    subheading: ['小見出し', 'サブタイトル'],
    ctaLabel: ['ボタンの文言', 'ボタンのテキスト'],
    cta: ['ボタン', 'CTA'],
  },
  ko: {
    heading: ['제목', '헤드라인'],
    subheading: ['부제목', '소제목'],
    ctaLabel: ['버튼 문구', '버튼 텍스트'],
    cta: ['버튼'],
  },
};

/** 値：普通の文言と、接続詞・句読点・項目の言葉・否定の言葉を含む文言 */
const VALUES: Record<Lang, { v: string; adversarial: boolean }[]> = {
  en: [
    { v: 'New Light', adversarial: false },
    { v: 'Design and Color', adversarial: true },
    { v: 'Light, Color & Form', adversarial: true },
    { v: 'Button Guide', adversarial: true },
    { v: 'Headlines for Teams', adversarial: true },
    { v: 'Never Settle', adversarial: true },
  ],
  ja: [
    { v: '新しい光', adversarial: false },
    { v: '光と色のデザイン', adversarial: true },
    { v: '光、色、かたち。', adversarial: true },
    { v: 'ボタンひとつで相談', adversarial: true },
    { v: '見出しより光を', adversarial: true },
    { v: '変えない明るさ', adversarial: true },
  ],
  ko: [
    { v: '새로운 빛', adversarial: false },
    { v: '빛과 색의 디자인', adversarial: true },
    { v: '빛, 색, 형태.', adversarial: true },
    { v: '버튼 하나로 상담', adversarial: true },
    { v: '제목보다 빛', adversarial: true },
    { v: '바뀌지 않는 밝기', adversarial: true },
  ],
};

/** 韓国語の助詞（받침の有無） */
function josa(word: string, withFinal: string, without: string): string {
  const last = word.trim().at(-1) ?? '';
  const code = last.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return `${word}${without}`;
  return `${word}${code % 28 ? withFinal : without}`;
}
/** 으로/로（ㄹ 받침は로） */
function ro(word: string): string {
  const last = word.trim().at(-1) ?? '';
  const code = last.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return `${word}로`;
  const fin = code % 28;
  return `${word}${fin && fin !== 8 ? '으로' : '로'}`;
}

type Change = (x: string, v: string) => string;
type Keep = (y: string) => string;

const q = (lang: Lang, v: string) =>
  lang === 'en' ? `"${v}"` : lang === 'ja' ? `「${v}」` : `"${v}"`;

/** 変える依頼（plain：限定しない／only：だけ） */
const CHANGE: Record<Lang, { form: string; only: boolean; make: Change }[]> = {
  en: [
    { form: 'plain', only: false, make: (x, v) => `Change the ${x} to ${v}.` },
    { form: 'plain-set', only: false, make: (x, v) => `Please set the ${x} to ${v}.` },
    { form: 'only', only: true, make: (x, v) => `Change only the ${x} to ${v}.` },
    { form: 'only-front', only: true, make: (x, v) => `Only update the ${x} to ${v}.` },
    { form: 'just', only: true, make: (x, v) => `Just change the ${x} to ${v}.` },
    {
      form: 'nothing-else',
      only: true,
      make: (x, v) => `Change the ${x} to ${v} and nothing else.`,
    },
  ],
  ja: [
    { form: 'plain', only: false, make: (x, v) => `${x}を${v}に変えて。` },
    { form: 'plain-polite', only: false, make: (x, v) => `${x}を${v}に変更してください。` },
    { form: 'only', only: true, make: (x, v) => `${x}だけ${v}に変えて。` },
    { form: 'only-nomi', only: true, make: (x, v) => `${x}のみ${v}に変更してください。` },
    {
      form: 'rest-inline',
      only: true,
      make: (x, v) => `${x}を${v}に変えて、それ以外は変更しないでください。`,
    },
  ],
  ko: [
    { form: 'plain', only: false, make: (x, v) => `${josa(x, '을', '를')} ${ro(v)} 바꿔 주세요.` },
    {
      form: 'plain-edit',
      only: false,
      make: (x, v) => `${josa(x, '을', '를')} ${ro(v)} 수정해 주세요.`,
    },
    { form: 'only', only: true, make: (x, v) => `${x}만 ${ro(v)} 바꿔 주세요.` },
    {
      form: 'rest-inline',
      only: true,
      make: (x, v) => `${josa(x, '을', '를')} ${ro(v)} 바꾸고 나머지는 그대로 두세요.`,
    },
  ],
};

/** 変えない指示（明示の否定・禁止・受け身の否定・そのまま・触れない・ほかは変えない） */
const KEEP: Record<Lang, { form: string; rest?: boolean; make: Keep }[]> = {
  en: [
    { form: 'do-not', make: (y) => `Do not change the ${y}.` },
    { form: 'passive', make: (y) => `The ${y} must not be changed.` },
    { form: 'leave', make: (y) => `Leave the ${y} as it is.` },
    { form: 'prohibit', make: (y) => `Changing the ${y} is prohibited.` },
    { form: 'keep', make: (y) => `Keep the ${y} unchanged.` },
    { form: 'stay', make: (y) => `The ${y} should stay the same.` },
    { form: 'touch', make: (y) => `Don't touch the ${y}.` },
    { form: 'rest', rest: true, make: () => `Nothing else should change.` },
  ],
  ja: [
    { form: 'do-not', make: (y) => `${y}は変更しないで。` },
    { form: 'prohibit', make: (y) => `${y}は変更禁止。` },
    { form: 'passive', make: (y) => `${y}は変更されないようにしてください。` },
    { form: 'leave', make: (y) => `${y}はそのままにしてください。` },
    { form: 'touch', make: (y) => `${y}には触れないでください。` },
    { form: 'unneeded', make: (y) => `${y}の変更は不要です。` },
    { form: 'rest', rest: true, make: () => `ほかは変えないでください。` },
  ],
  ko: [
    { form: 'do-not', make: (y) => `${josa(y, '은', '는')} 바꾸지 마세요.` },
    { form: 'prohibit', make: (y) => `${josa(y, '은', '는')} 수정 금지입니다.` },
    { form: 'passive', make: (y) => `${josa(y, '은', '는')} 변경되지 않아야 합니다.` },
    { form: 'leave', make: (y) => `${josa(y, '은', '는')} 그대로 두세요.` },
    { form: 'touch', make: (y) => `${josa(y, '은', '는')} 건드리지 마세요.` },
    { form: 'rest', rest: true, make: () => `나머지는 바꾸지 마세요.` },
  ],
};

const TEXT_FIELDS: TextField[] = ['heading', 'subheading', 'ctaLabel'];
const KEEPS: KeepTarget[] = ['heading', 'subheading', 'ctaLabel', 'cta'];

/** 変える項目 × 変えない項目 × 言い方 × 値 × かっこの有無（言語ごと） */
export function matrixCases(): MatrixCase[] {
  const out: MatrixCase[] = [];
  for (const lang of ['en', 'ja', 'ko'] as Lang[])
    for (const change of TEXT_FIELDS)
      for (const ch of CHANGE[lang])
        for (const { v, adversarial } of VALUES[lang])
          for (const quoted of [true, false]) {
            const xs = WORDS[lang][change];
            const x = xs[(v.length + (quoted ? 1 : 0)) % xs.length]!;
            const changeText = ch.make(x, quoted ? q(lang, v) : v);
            const base = { lang, change, value: v, quoted, adversarialValue: adversarial };
            // 変えない指示なし
            out.push({
              ...base,
              text: changeText,
              keep: null,
              form: ch.form,
              restricted: ch.only,
            });
            for (const keep of KEEPS) {
              if (keep === change || (keep === 'cta' && change === 'ctaLabel')) continue;
              for (const k of KEEP[lang]) {
                // 「ほかは変えない」は変える項目ごとに 1 回だけ（見出しを変える依頼も含める：見出しはトップに 3 つある）
                if (k.rest && keep !== (change === 'heading' ? 'subheading' : 'heading')) continue;
                const ys = WORDS[lang][keep];
                const y = ys[(v.length + k.form.length) % ys.length]!;
                const keepText = k.make(y);
                // 変えない指示を後ろ・前に置く（前に置くのは一部の言い方だけ）
                out.push({
                  ...base,
                  text: `${changeText} ${keepText}`,
                  keep: k.rest ? null : keep,
                  form: `${ch.form}+${k.form}`,
                  restricted: true,
                });
                if (k.form === 'do-not' || k.form === 'leave')
                  out.push({
                    ...base,
                    text: `${keepText} ${changeText}`,
                    keep,
                    form: `${k.form}+${ch.form}`,
                    restricted: true,
                  });
              }
            }
          }
  return out;
}
