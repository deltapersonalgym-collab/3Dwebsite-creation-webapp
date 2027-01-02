import type { ScenePreset } from '@mirai/site-schema';

/**
 * P1 の設計の知見（3D の演出の系統ごとの、ページの骨組み・主ボタン・3D の使い方・文章の長さ）。
 * プロンプト（計画・ページの文章）と、計画からの決定的な骨組みの生成に使う。変えたら版を上げる（評価の比較条件）。
 */
export const GUIDANCE_VERSION = 'guidance-2026-12-09.2';

/** 出所と使ってよい範囲（P1 の要件：設計の知見・固定の例の出所と許諾を記録する） */
export const GUIDANCE_PROVENANCE = {
  author: 'voxigon の開発（このリポジトリのために書いた）',
  basis: [
    '一般的な Web の設計の原則：主な行動を1つに絞る／最初の画面に主ボタン／判断の材料（価格・所在地・仕様・連絡先）をはっきり示す／見出しは短く',
    'このリポジトリの 3D の演出の実装（packages/site-schema の createScene の既定値・部品の種類・公開ページの描画）',
  ],
  thirdPartyMaterial: 'なし（第三者の文章・デザイン・サイトを写していない）',
  permittedUse: '製品のプロンプト・評価・文書で使用・改変・再配布してよい（voxigon の著作物）',
} as const;

export type Purpose = 'inquiry' | 'document_request' | 'reservation';
export type SectionType =
  | 'hero'
  | 'text'
  | 'features'
  | 'specs'
  | 'cases'
  | 'cta'
  | 'contact_form'
  | 'faq';
export type PageKind = 'home' | 'product' | 'service' | 'case' | 'about' | 'contact' | 'custom';

export interface FamilyGuide {
  preset: ScenePreset;
  /** 計画のプロンプトに入れる、系統を選ぶ目安 */
  when: string;
  /** 3D の使い方（計画・ページの文章のプロンプト） */
  scene: string;
  /** 主な行動の既定（依頼から読み取れないとき） */
  defaultPurpose: Purpose;
  /** 骨組みの既定（計画のページが足りないときに補う。home・本文のページ・フォームのページの順） */
  pages: { key: string; kind: PageKind; sections: SectionType[] }[];
  /** 照明の既定 */
  lighting: 'studio' | 'warm' | 'cool' | 'dramatic' | 'daylight';
}

export const FAMILY_GUIDES: Record<ScenePreset, FamilyGuide> = {
  product_turntable: {
    preset: 'product_turntable',
    when: '形・質感を見て選ぶ製品（工芸品・家電・音響・道具・部品）。主役が1つの物',
    scene:
      '製品を台の上で回す。最初の画面の右（スマホでは上）に置き、見出しの横で形が分かる大きさにする。subject は製品名',
    defaultPurpose: 'inquiry',
    pages: [
      { key: 'home', kind: 'home', sections: ['hero', 'features', 'specs', 'cta'] },
      { key: 'product', kind: 'product', sections: ['text', 'specs', 'faq'] },
      { key: 'contact', kind: 'contact', sections: ['contact_form'] },
    ],
    lighting: 'studio',
  },
  scroll_explainer: {
    preset: 'scroll_explainer',
    when: '手順・仕組み・工程を順に理解してもらうサービス（製造の受託・保守・導入の支援・教室）',
    scene:
      'スクロールに合わせて視点を変え、3〜5 段階で工程を説明する。steps は工程の短い説明（各 20 文字程度。英語は 6 語程度）',
    defaultPurpose: 'inquiry',
    pages: [
      { key: 'home', kind: 'home', sections: ['hero', 'text', 'features', 'cta'] },
      { key: 'service', kind: 'service', sections: ['features', 'faq'] },
      { key: 'contact', kind: 'contact', sections: ['contact_form'] },
    ],
    lighting: 'cool',
  },
  spatial_exhibit: {
    preset: 'spatial_exhibit',
    when: '場所に来てもらう事業（ギャラリー・ショールーム・宿・展示・体験の場）。空間と訪問が主役',
    scene:
      '展示室の台座に置き、注目点（2〜4 件）から各ページへ案内する。hotspots の label は短く（10 文字程度）、to は page:<key>',
    defaultPurpose: 'reservation',
    pages: [
      { key: 'home', kind: 'home', sections: ['hero', 'text', 'cta'] },
      { key: 'visit', kind: 'about', sections: ['text', 'faq'] },
      { key: 'reserve', kind: 'contact', sections: ['contact_form'] },
    ],
    lighting: 'warm',
  },
};

/** 主な行動の選び方（計画のプロンプト） */
export const PURPOSE_GUIDE = `- reservation（予約）：来店・見学・宿泊・体験・展示の訪問の日時を決める行動
- document_request（資料請求）：法人の比較・検討で、カタログ・仕様書・料金表を受け取る行動
- inquiry（問い合わせ）：見積もり・相談・卸・取材など、上のどれでもない行動`;

/** 文章の長さの目安（編集しやすさ。言語ごと） */
export const COPY_LIMITS = {
  ja: { heading: 30, cta: 12, body: 160 },
  en: { heading: 60, cta: 24, body: 300 },
  ko: { heading: 30, cta: 12, body: 180 },
} as const;

/** ページの文章の書き方（ページの文章のプロンプト） */
export const COPY_GUIDE = `- 見出しは訪問者が得るものを1つだけ言う。会社名だけの見出しにしない。
- hero の subheading は誰に・何を・どこで（確認済みの事実の範囲）を1〜2文で。
- 確認済みの価格・所在地・仕様・連絡先は、割り当てたページで値をそのまま書く（言い換えない・丸めない）。
- 主ボタンの文は行動を表す短い動詞句（例：資料を請求する／Book a visit／방문 예약하기）。
- features は 3〜4 件。各 body は1〜2文。具体的な事実がない項目は、断定しない書き方にする。
- faq は訪問者が実際に迷う点（申し込みの流れ・所要時間・対象）を 3 件まで。確認済みでない数・価格を答えに書かない。`;

/** 照明ごとの背景（3D の背景の色。照明と雰囲気をそろえる） */
export const BACKGROUND_BY_LIGHTING: Record<FamilyGuide['lighting'], string> = {
  studio: '#f4f4f5',
  warm: '#ede7df',
  cool: '#eef2f7',
  dramatic: '#1f2328',
  daylight: '#f3f6f2',
};

/** WCAG の相対輝度（#rrggbb） */
function luminance(hex: string): number {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = v.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** 白い文字とのコントラスト比 */
export const contrastWithWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05);

/**
 * 主ボタンの色（公開ページの主ボタンは白い文字）を、白い文字のコントラスト比が 4.5 以上になるまで同じ色味のまま暗くする
 * （WCAG 2.2 の 1.4.3。描画の確認で測った欠陥 cta_contrast を初稿の段で防ぐ）。直さなければそのまま返す
 */
export function readablePrimary(hex: string): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex) || contrastWithWhite(hex) >= 4.5) return hex;
  let rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  let out = hex;
  for (let i = 0; i < 40 && contrastWithWhite(out) < 4.5; i++) {
    rgb = rgb.map((c) => Math.floor(c * 0.92));
    out = `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  }
  return out;
}
