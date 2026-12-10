import { describe, expect, it } from 'vitest';
import { parseEditRequest, type FieldKind } from './edit-request';
import { editIntent } from './intent';

/**
 * P1-A-004（3 回目）：依頼の文を「変える項目」「変えない項目」「新しい文言」に分ける。文はすべてこの試験のために
 * 作ったもの（開発用の固定のサイト＝照明の会社に合わせた言い回し）で、判定の集合の課題の文ではない
 */
const CTA: FieldKind[] = ['ctaLabel', 'ctaAction'];
const sorted = (xs: readonly string[]) => [...xs].sort();

describe('監査で示された 3 つの文（P1-A-004 の 3 回目）', () => {
  it.each([
    ['Change the heading to New Light', [], ['New Light']],
    ['見出しを「新しい光」に変えて。ボタンは変更しないで。', CTA, ['新しい光']],
    ['Change the heading to "New Light" and leave the CTA unchanged.', CTA, ['New Light']],
  ])('%s → 変えるのは見出しだけ', (text, keep, replacements) => {
    const r = parseEditRequest(text);
    expect(r.modify).toEqual(['heading']);
    expect(sorted(r.keep)).toEqual(sorted(keep));
    expect(r.replacements).toEqual(replacements);
    expect(r.conflicts).toEqual([]);
    expect(editIntent(text)).toMatchObject({ heading: true, headingOnly: true, addPage: false });
  });
});

describe('変える項目・変えない項目・新しい文言（日本語・英語・韓国語）', () => {
  it.each<[string, { modify: FieldKind[]; keep?: FieldKind[]; replacements?: string[] }]>([
    // 言い換え・かっこのない新しい文言（文言の中の項目の言葉は読まない）
    [
      'Update the headline to Light and Shadow',
      { modify: ['heading'], replacements: ['Light and Shadow'] },
    ],
    [
      'Please make the heading say Warm Light for Every Room',
      { modify: ['heading'], replacements: ['Warm Light for Every Room'] },
    ],
    [
      'Use Lighting That Listens as the headline',
      { modify: ['heading'], replacements: ['Lighting That Listens'] },
    ],
    ['heading: New Light', { modify: ['heading'], replacements: ['New Light'] }],
    ['見出しを新しい光に変えて', { modify: ['heading'], replacements: ['新しい光'] }],
    [
      '見出しの文言を照明のある暮らしにしてください',
      { modify: ['heading'], replacements: ['照明のある暮らし'] },
    ],
    ['見出しを照明が映える店に変えて', { modify: ['heading'], replacements: ['照明が映える店'] }],
    ['ヘッドラインを明るい未来に変更', { modify: ['heading'], replacements: ['明るい未来'] }],
    ['제목을 새로운 빛으로 바꿔 주세요', { modify: ['heading'], replacements: ['새로운 빛'] }],
    [
      '헤드라인을 조명이 있는 생활로 수정해 주세요',
      { modify: ['heading'], replacements: ['조명이 있는 생활'] },
    ],
    ["제목만 '새로운 빛'으로 바꿔 주세요", { modify: ['heading'], replacements: ['새로운 빛'] }],
    // 変えない指示（否定・そのまま・as is・그대로・without・but not）
    [
      'Change the heading to New Light but keep the button text and link as they are',
      { modify: ['heading'], keep: CTA, replacements: ['New Light'] },
    ],
    [
      "Update the headline to Bright Ideas. Don't touch the subheading or the CTA.",
      { modify: ['heading'], keep: ['subheading', ...CTA] },
    ],
    [
      'Change the heading to New Light without changing the button',
      { modify: ['heading'], keep: CTA },
    ],
    ['Change the heading but not the CTA', { modify: ['heading'], keep: CTA }],
    ['Change the heading to New Light (keep the CTA)', { modify: ['heading'], keep: CTA }],
    [
      'Rewrite the heading to sound warmer; everything else stays the same',
      { modify: ['heading'], keep: [] },
    ],
    ['見出しを新しい光に変えて、ボタンはそのままにして', { modify: ['heading'], keep: CTA }],
    [
      'ボタンの文言は変えずに、見出しを「やわらかな光の店」に変えて',
      { modify: ['heading'], keep: ['ctaLabel'] },
    ],
    [
      '見出しだけ短くして。小見出しとボタンには触らないでください',
      { modify: ['heading'], keep: ['subheading', ...CTA] },
    ],
    [
      '見出しは「新しい光」で、ボタンは「資料を請求」のまま',
      { modify: ['heading'], keep: CTA, replacements: ['新しい光', '資料を請求'] },
    ],
    ['見出しを新しい光に変えて（ボタンはそのまま）', { modify: ['heading'], keep: CTA }],
    ['제목을 "새로운 빛"으로 바꾸고 버튼은 그대로 두세요', { modify: ['heading'], keep: CTA }],
    ['버튼은 바꾸지 말고 제목만 바꿔 주세요', { modify: ['heading'], keep: CTA }],
    [
      '제목을 바꿔 주세요. 버튼 링크는 그대로 유지해 주세요.',
      { modify: ['heading'], keep: ['ctaAction'] },
    ],
    // 本当に複数の項目を変える依頼
    [
      'Change the heading to New Light and the button to Shop now',
      { modify: ['heading', 'ctaLabel'], replacements: ['New Light', 'Shop now'] },
    ],
    ['Shorten the heading and the description', { modify: ['heading', 'body'] }],
    [
      '見出しを「やわらかな光の店」に、ボタンの文言を「カタログを見る」に変えて',
      { modify: ['heading', 'ctaLabel'] },
    ],
    [
      '見出しを新しい光に、ボタンの文言をカタログを見るに変えて',
      { modify: ['heading', 'ctaLabel'], replacements: ['新しい光', 'カタログを見る'] },
    ],
    [
      '제목은 새로운 빛으로, 버튼은 카탈로그 보기로 바꿔 주세요',
      { modify: ['heading', 'ctaLabel'], replacements: ['새로운 빛', '카탈로그 보기'] },
    ],
    ['제목과 부제목을 짧게 해 주세요', { modify: ['heading', 'subheading'] }],
    // 「…の色」「heading color」：前の項目は場所の指定で、変えるのは後の項目
    ['ボタンの色を変えて', { modify: ['theme'] }],
    ['Make the heading color darker', { modify: ['theme'] }],
  ])('%s', (text, want) => {
    const r = parseEditRequest(text);
    expect(sorted(r.modify)).toEqual(sorted(want.modify));
    expect(sorted(r.keep)).toEqual(sorted(want.keep ?? []));
    if (want.replacements) expect(r.replacements).toEqual(want.replacements);
    expect(r.conflicts).toEqual([]);
  });

  it.each<[string, { modify: FieldKind[]; keep: FieldKind[]; broad: boolean }]>([
    ['Change everything except the heading', { modify: [], keep: ['heading'], broad: true }],
    ["Don't change anything except the heading", { modify: ['heading'], keep: [], broad: false }],
    ['見出し以外を変えて', { modify: [], keep: ['heading'], broad: true }],
    ['ボタン以外は変えないで', { modify: ['ctaLabel'], keep: [], broad: false }],
    ['제목 빼고 다 바꿔 주세요', { modify: [], keep: ['heading'], broad: true }],
    // 「… 말고」（…ではなく）は、ほかの全体を含めない
    ['제목 말고 버튼을 바꿔 주세요', { modify: ['ctaLabel'], keep: ['heading'], broad: false }],
  ])('以外・except・말고：%s', (text, want) => {
    const r = parseEditRequest(text);
    expect(sorted(r.modify)).toEqual(sorted(want.modify));
    expect(sorted(r.keep)).toEqual(sorted(want.keep));
    expect(r.broad).toBe(want.broad);
  });

  it.each([
    ['見出しを変えて。見出しは変えないで', ['heading']],
    ['Change the button text but keep the button', ['ctaLabel']],
    ['버튼 문구를 바꾸되 버튼은 그대로 두세요', ['ctaLabel']],
  ])('「変える」と「変えない」の両方：%s', (text, conflicts) => {
    expect(parseEditRequest(text).conflicts).toEqual(conflicts);
    expect(editIntent(text).headingOnly).toBe(false);
  });

  it.each([
    'ボタンを消して、見出しを変えて',
    'Remove the button and change the heading',
    '버튼을 삭제하고 제목을 바꿔 주세요',
  ])('追加・削除は文言の書き換えではない：%s', (text) => {
    expect(parseEditRequest(text).structural).toBe(true);
    expect(editIntent(text).headingOnly).toBe(false);
  });
});

/**
 * 決まった言葉の例外ではなく、文の中の役割で読むことの確かめ：項目の言葉（12 種類 × 3 言語）を、(a) 変えないの
 * 節に置くと変えない項目になり、(b) 新しい文言の中に置くと読まない。どちらでも、見出しだけの依頼のまま
 */
describe('項目の言葉の役割（変えない節・新しい文言の中）', () => {
  const words: [FieldKind[], string, string, string][] = [
    [['subheading'], 'subheading', '小見出し', '부제목'],
    [CTA, 'button', 'ボタン', '버튼'],
    [CTA, 'CTA', 'CTA', 'CTA'],
    [['ctaAction'], 'button link', 'ボタンのリンク先', '버튼 링크'],
    [['body'], 'description', '説明文', '본문'],
    [['image'], 'image', '画像', '이미지'],
    [['theme'], 'background color', '背景色', '배경색'],
    [['layout'], 'layout', 'レイアウト', '레이아웃'],
    [['scene'], '3D scene', '3Dの演出', '3D 연출'],
    [['pageTitle'], 'page title', 'ページのタイトル', '페이지 제목'],
    [['navigation'], 'menu', 'メニュー', '메뉴'],
    [['price'], 'price', '価格', '가격'],
  ];
  // 韓国語の助詞（은/는・이/가）は、語の最後の音節にパッチムがあるかで決まる
  const batchim = (w: string) => {
    const c = w.charCodeAt(w.length - 1);
    return c >= 0xac00 && c <= 0xd7a3 ? (c - 0xac00) % 28 !== 0 : false;
  };
  const topic = (w: string) => (batchim(w) ? '은' : '는');
  const subject = (w: string) => (batchim(w) ? '이' : '가');

  it.each(words)('%j：変えないの節', (fields, en, ja, ko) => {
    for (const text of [
      `Change the heading to New Light and leave the ${en} unchanged`,
      `Change the heading to New Light. Do not change the ${en}.`,
      `見出しを「新しい光」に変えて。${ja}は変更しないで。`,
      `${ja}はそのままで、見出しを新しい光に変えて`,
      `제목을 "새로운 빛"으로 바꾸고 ${ko}${topic(ko)} 그대로 두세요`,
      `${ko}${topic(ko)} 바꾸지 말고 제목을 새로운 빛으로 바꿔 주세요`,
    ]) {
      const r = parseEditRequest(text);
      expect({ text, modify: r.modify, keep: sorted(r.keep) }).toEqual({
        text,
        modify: ['heading'],
        keep: sorted(fields),
      });
      expect({ text, headingOnly: editIntent(text).headingOnly }).toEqual({
        text,
        headingOnly: true,
      });
    }
  });

  it.each(words)('%j：新しい文言の中', (_fields, en, ja, ko) => {
    for (const text of [
      `Change the heading to Better ${en} Every Day`,
      `見出しを${ja}のある暮らしに変えて`,
      `제목을 ${ko}${subject(ko)} 있는 생활로 바꿔 주세요`,
    ]) {
      const r = parseEditRequest(text);
      expect({ text, modify: r.modify, keep: r.keep }).toEqual({
        text,
        modify: ['heading'],
        keep: [],
      });
      expect(r.replacements).toHaveLength(1);
      expect({ text, headingOnly: editIntent(text).headingOnly }).toEqual({
        text,
        headingOnly: true,
      });
    }
  });
});
