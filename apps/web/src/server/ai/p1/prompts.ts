import type { SiteLang } from '@mirai/site-schema';
import { CTA_TARGETS, SCENE_CATALOG, SECTION_CATALOG } from '../catalog';
import type { FactInput } from '../fact-guard';
import { factsBlock } from '../prompts';
import type { ChatMessage } from '../provider';
import type { AssetHint, GroundedPlan, PageSkeleton } from './brief-plan';
import { COPY_GUIDE, COPY_LIMITS, FAMILY_GUIDES, PURPOSE_GUIDE } from './guidance';

/** P1 のプロンプトの版。文面を変えたら上げる（生成ジョブ・評価に記録する） */
export const P1_PROMPT_VERSION = 'p1-prompt-2026-12-09.1';

const LOCALE_NAME = { ja: '日本語', en: '英語（English）', ko: '韓国語（한국어）' } as const;

const FACT_RULES = `- 価格・料金・割引・無料・導入社数・実績・受賞・シェア・No.1・満足度などは、事業情報の「確認済み」にあるものだけを書く。「未確認」・事業情報にないものは書かない（推測で補わない）。
- 電話番号・メールアドレス・所在地・会社名は事業情報にあるものだけを使う。`;

function assetsBlock(assets: AssetHint[]): string {
  if (!assets.length) return '（なし。3D は仮の形で表示する）';
  return assets
    .map((a) => `- ${a.kind}: ${a.name}（権利${a.rightsConfirmed ? '確認済み' : '未確認'}）`)
    .join('\n');
}

function languageBlock(contentLocale: SiteLang, responseLocale: SiteLang): string {
  return `説明・確認の質問（questions・missingInfo）：${LOCALE_NAME[responseLocale]}
サイトの文章（ページ名・見出し・本文・ボタン・フォーム）：${LOCALE_NAME[contentLocale]}
依頼文が別の言語で書かれていても、サイトの文章は指定の言語で自然に書く（直訳調にしない）。会社名・製品名・型番・数値・単位は原文のまま。`;
}

/** 1回目：依頼・事業情報・素材から、構造化した計画を作る（文章は書かない） */
export function planMessages(input: {
  brief: string;
  facts: FactInput[];
  assets: AssetHint[];
  currentSiteName: string;
  contentLocale: SiteLang;
  responseLocale: SiteLang;
}): ChatMessage[] {
  const families = Object.values(FAMILY_GUIDES)
    .map((g) => `- ${g.preset}：${g.when}。${g.scene}`)
    .join('\n');
  const system = `【P1:計画】あなたは事業者向けの 3D の Web サイトの設計者です。依頼・事業情報・素材を読み、サイトの計画（構造）を JSON で返します。文章（見出し・本文）はまだ書きません。

規則：
- 出力は JSON だけ。前置き・説明・コードブロックは付けない。
${FACT_RULES}
- 事業の目的（goal）と訪問者（audience）を1文ずつ。伝えることを重要な順に messages（3〜5 件）。
- 主な行動（primaryAction）を1つ選ぶ：
${PURPOSE_GUIDE}
- 3D の演出の系統（family）を1つ選ぶ：
${families}
- ページは 3〜5 枚。最初はトップ（kind "home"、最初の部品は hero）。主な行動のフォーム（contact_form）を置くページを1枚。
- 各ページの sections は部品の type の並び。facts はそのページに載せる「確認済み」の事業情報のキー。
- 事業の内容が分からないほど依頼が短いときだけ status "needs_input" で質問する（最大 3 件）。情報が一部足りないだけなら計画を作り、足りない情報を missingInfo に書く。

部品（type）：${Object.keys(SECTION_CATALOG).join(', ')}
ページの種類（kind）：home, product, service, case, about, contact, custom

出力形式：
{"status":"ok","siteName":"…","goal":"…","audience":"…","primaryAction":"inquiry|document_request|reservation",
 "family":"product_turntable|scroll_explainer|spatial_exhibit",
 "scene":{"subject":"3D で見せるもの","lighting":"studio|warm|cool|dramatic|daylight","material":"素材感","motion":"動きの意図"},
 "messages":["…"],"pages":[{"key":"home","kind":"home","title":"…","purpose":"…","sections":["hero","features","cta"],"facts":["…"]}],
 "cta":{"label":"主ボタンの文"},"theme":{"primary":"#RRGGBB","secondary":"#RRGGBB","headingFont":"gothic|mincho|rounded"},
 "missingInfo":["…"]}
または {"status":"needs_input","questions":["…"]}`;
  const user = `### 依頼
${input.brief}

### 事業情報
${factsBlock(input.facts)}

### 素材
${assetsBlock(input.assets)}

### 現在のサイト名
${input.currentSiteName}

### 言語
${languageBlock(input.contentLocale, input.responseLocale)}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** 2回目以降：計画のページ1枚の文章を書く（部品の並び・行き先・事実はサーバーが決めた骨組みに従う） */
export function pageMessages(input: {
  brief: string;
  grounded: GroundedPlan;
  page: PageSkeleton;
  facts: FactInput[];
  contentLocale: SiteLang;
  responseLocale: SiteLang;
}): ChatMessage[] {
  const { grounded: g, page } = input;
  const lim = COPY_LIMITS[input.contentLocale];
  const sections = page.sections
    .map((t) => `- ${t}: ${SECTION_CATALOG[t]}`)
    .filter((v, i, a) => a.indexOf(v) === i)
    .join('\n');
  const sceneRule = page.scene
    ? `- scene を必ず付ける：{"preset":"${page.scene.preset}","subject":"${page.scene.subject}"${
        page.scene.preset === 'scroll_explainer'
          ? ',"steps":["…"]'
          : page.scene.preset === 'spatial_exhibit'
            ? ',"hotspots":[{"label":"…","to":"page:<key>"}]'
            : ''
      }}。${SCENE_CATALOG[page.scene.preset]}`
    : '- scene は付けない。';
  const system = `【P1:ページ】あなたは事業者向けの Web サイトのコピーライターです。決まった計画のページ1枚の文章を JSON で書きます。

規則：
- 出力は JSON だけ。前置き・説明・コードブロックは付けない。
${FACT_RULES}
- sections は「部品の並び」の type をその順に、すべて書く（足さない・減らさない・並べ替えない）。
- 「このページに必ず載せる事業情報」は値をそのまま書く。「事業情報」は確認済みのものだけ（ほかの価格・実績・連絡先は書かない）。
- 見出しは ${lim.heading} 文字以内、ボタンの文は ${lim.cta} 文字以内、本文は1段落 ${lim.body} 文字以内を目安にする。
${COPY_GUIDE}
${sceneRule}
- CTA（primaryCta・primary 等）は {"label":"…","to":"…"}。主な行動へは "page:${g.formKey}"。${CTA_TARGETS}
- contact_form の purpose は "${g.purpose}"。

部品の props：
${sections}

出力形式：
{"key":"${page.key}","title":"…","slug":"${page.home ? '' : page.key.replace(/_/g, '-')}","kind":"${page.kind}","description":"…",${page.scene ? '"scene":{…},' : ''}"sections":[{"type":"${page.sections[0]}","factKeys":["…"],"props":{…}}]}`;
  const plan = {
    siteName: g.plan.siteName,
    goal: g.plan.goal,
    audience: g.plan.audience,
    messages: g.plan.messages,
    primaryAction: g.purpose,
    ctaLabel: g.plan.cta.label,
    pages: g.pages.map((p) => ({ key: p.key, kind: p.kind, title: p.title, purpose: p.purpose })),
  };
  const user = `### 依頼
${input.brief}

### 計画
${JSON.stringify(plan)}

### ページ
${JSON.stringify({ key: page.key, kind: page.kind, title: page.title, purpose: page.purpose, sections: page.sections })}

### 部品の並び
${page.sections.join(', ')}

### このページに必ず載せる事業情報
${page.facts.length ? factsBlock(page.facts) : '（なし）'}

### 事業情報
${factsBlock(input.facts.filter((f) => f.status === 'verified'))}

### 現在のサイト名
${g.plan.siteName}

### 言語
${languageBlock(input.contentLocale, input.responseLocale)}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
