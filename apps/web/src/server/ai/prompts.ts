import type { SiteDocument } from '@mirai/site-schema';
import { CTA_TARGETS, PAGE_KINDS, SCENE_CATALOG, SECTION_CATALOG } from './catalog';
import type { FactInput } from './fact-guard';
import type { ChatMessage } from './provider';

/** プロンプトの版。文面を変えたら上げる（生成ジョブと評価結果に記録する） */
export const PROMPT_VERSION = 'prompt-2026-12-08.4-i18n';

const STATUS_LABEL: Record<FactInput['status'], string> = {
  verified: '確認済み',
  unverified: '未確認',
  rejected: '誤り（使わない）',
};

export function factsBlock(facts: FactInput[]): string {
  const usable = facts.filter((f) => f.status !== 'rejected');
  if (usable.length === 0) return '（登録なし）';
  return usable
    .map((f) => `- [${STATUS_LABEL[f.status]}] ${f.key}（${f.category}）${f.label}: ${f.value}`)
    .join('\n');
}

const COMMON_RULES = `- 出力は JSON だけ。前置き・説明・コードブロックは付けない。
- 価格・料金・割引・無料・導入社数・実績・受賞・シェア・No.1・満足度などは、事業情報の「確認済み」に書かれているものだけを書く。「未確認」や事業情報にないものは書かない（推測で補わない）。
- 電話番号・メールアドレス・所在地・会社名は事業情報にあるものだけを使う。
- 部品カタログにない部品・HTML・スクリプト・CSS・コードを書かない。
- 訪問者が判断に使える具体的な文章にする（言語は「言語」の指定に従う）。誇張や断定（必ず・絶対・業界最高など）は避ける。`;

const LOCALE_NAME = { ja: '日本語', en: '英語（English）', ko: '韓国語（한국어）' } as const;

/** 初稿：事業の説明から、複数ページの設計案（SitePlan）を作る */
export function draftMessages(input: {
  brief: string;
  facts: FactInput[];
  currentSiteName: string;
  /** サイトの文章の言語（サイトの既定の言語） */
  contentLocale?: 'ja' | 'en' | 'ko';
  /** 確認の質問の言語（依頼した人の管理画面の言語） */
  responseLocale?: 'ja' | 'en' | 'ko';
}): ChatMessage[] {
  const system = `【初稿】あなたは日本の事業者向けWebサイトの設計者です。依頼と事業情報から、複数ページのサイト設計案を作ります。

規則：
${COMMON_RULES}
- ページは2〜6枚。トップ（slug は空文字）を必ず含め、訪問者が取ってほしい行動（資料請求・問い合わせ・予約など）への導線を各ページに置く。問い合わせ用のページには contact_form を置く。
- 用途に合う3D演出を、トップまたは主要なページに1つ以上選ぶ（scene）。製品なら商品回転、サービス・仕組みならスクロール解説、ショールーム・展示なら空間展示。
- 依頼が短すぎて、誰に何を伝えるサイトか分からない場合だけ status "needs_input" で質問する（最大3件）。

部品カタログ（sections の type）：
${Object.entries(SECTION_CATALOG)
  .map(([k, v]) => `- ${k}: ${v}`)
  .join('\n')}

3D演出（scene.preset）：
${Object.entries(SCENE_CATALOG)
  .map(([k, v]) => `- ${k}: ${v}`)
  .join('\n')}

ページの種類（kind）：${PAGE_KINDS}
CTA（primaryCta・primary 等）は {"label": "…", "to": "…"}。${CTA_TARGETS}

出力形式：
{"status":"ok","siteName":"…","theme":{"primary":"#RRGGBB","secondary":"#RRGGBB","headingFont":"gothic|mincho|rounded"},
 "pages":[{"key":"home","title":"…","slug":"","kind":"home","description":"…",
   "scene":{"preset":"product_turntable","subject":"…","steps":["…"],"hotspots":[{"label":"…","to":"page:contact"}],"lighting":"studio"},
   "sections":[{"type":"hero","factKeys":["…"],"props":{…}}]}],
 "navigation":["home","…"],"usedFacts":["事業情報のキー"]}
または {"status":"needs_input","questions":["…"]}`;
  const user = `### 依頼
${input.brief}

### 事業情報
${factsBlock(input.facts)}

### 現在のサイト名
${input.currentSiteName}

### 言語
説明・確認の質問（questions）：${LOCALE_NAME[input.responseLocale ?? 'ja']}
サイトの文章（ページ名・見出し・本文・ボタン・フォーム）：${LOCALE_NAME[input.contentLocale ?? 'ja']}
依頼文が別の言語で書かれていても、サイトの文章は指定の言語で自然に書く（直訳調にしない）。会社名・製品名・型番・数値・単位は原文のまま。`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** 部分修正に渡す現在の設計（長い本文は省略し、ID と項目名を残す） */
export function outline(doc: SiteDocument): unknown {
  const cut = (v: unknown): unknown => {
    if (typeof v === 'string') return v.length > 240 ? `${v.slice(0, 240)}…（省略）` : v;
    if (Array.isArray(v)) return v.map(cut);
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x)]));
    return v;
  };
  return {
    meta: { name: doc.meta.name },
    theme: doc.theme,
    navigation: doc.navigation.items,
    pages: doc.pages.map((p) => ({
      id: p.id,
      title: p.title,
      slug: p.slug,
      kind: p.kind,
      ...(p.scene
        ? {
            scene: {
              id: p.scene.id,
              preset: p.scene.preset,
              alt: p.scene.alt,
              display: p.scene.display,
              lighting: p.scene.lighting,
              motion: p.scene.motion,
              background: p.scene.background,
              camera: p.scene.camera,
              mobile: p.scene.mobile,
              steps: p.scene.steps?.map((s) => ({ id: s.id, caption: s.caption })),
              hotspots: p.scene.hotspots?.map((h) => ({
                id: h.id,
                label: h.label,
                target: h.target,
              })),
              model: p.scene.model ? '（3Dモデル素材あり）' : undefined,
            },
          }
        : {}),
      sections: p.sections.map((s) =>
        cut({ id: s.id, type: s.type, layout: s.layout, props: s.props }),
      ),
    })),
  };
}

/** 部分修正：指示に関係する要素だけを型付きの編集操作で変える */
export function editMessages(input: {
  instruction: string;
  scope: string[] | null;
  allowedPaths?: string[] | null;
  responseLocale?: 'ja' | 'en' | 'ko';
  contentLocale?: 'ja' | 'en' | 'ko';
  doc: SiteDocument;
  facts: FactInput[];
}): ChatMessage[] {
  const responseLocale = input.responseLocale ?? 'ja';
  const contentLocale = input.contentLocale ?? 'ja';
  const system = `【部分修正】あなたは既存のWebサイトを、依頼された箇所だけ修正します。設計データ（JSON）と依頼を読み、編集操作（ops）を返します。

規則：
${COMMON_RULES}
- 依頼に関係しない要素は変更しない。変更する要素を targets に必ず挙げる。
- 依頼の対象がどれか判断できない・複数の解釈があるときは status "needs_input" で質問する（最大3件）。
- 依頼が規則に反する（未確認の価格を載せる等）ときは status "refused" で理由を返す。
- 既存の要素は設計データの id で指す。新しい要素の id は "new:<英小文字の名前>"（同じ名前は同じ要素）。
- 「変更してよい項目」が指定されたときは、その項目だけを変える（例：motion.rotateSpeed なら回転速度だけ。他の項目・他の部品は変えない）。
- 説明・確認の質問は「言語」の指定に従う。サイトの文章は「サイトの文章」の言語で自然に書く（直訳調にしない）。会社名・製品名・型番・数値・単位は原文のまま。
- type が extension_block のセクション（導入した拡張のブロック）は追加しない。extensionId・blockId・settings は変えない（fallback の文だけは変えてよい）。

targets の書き方：theme ／ navigation ／ meta ／ pages（ページの追加・削除・並べ替え）／ page:<pageId> ／ section:<sectionId> ／ scene:<pageId>

ops（すべて JSON オブジェクト）：
- {"op":"update_section","pageId":"…","sectionId":"…","changes":{"props":{"heading":"…"}}}（部分変更。配列は丸ごと置き換え）
- {"op":"add_section","pageId":"…","section":{"id":"new:faq","type":"faq","props":{…}},"index":1}
- {"op":"remove_section","pageId":"…","sectionId":"…"} ／ {"op":"move_section","pageId":"…","sectionId":"…","toIndex":0}
- {"op":"set_section_layout","pageId":"…","sectionId":"…","device":"mobile","layout":{"order":-1}}（スマホだけ先頭へ。hidden:true で非表示）
- {"op":"update_scene","pageId":"…","changes":{"motion":{"rotateSpeed":3}}}（3D演出の部分変更。回転速度は 回/分、lighting.preset は studio|warm|cool|dramatic|daylight）
- {"op":"set_scene","pageId":"…","scene":null}（3D演出の削除）
- {"op":"add_page","page":{"id":"new:cases","slug":"cases","title":"…","kind":"case","sections":[…]}}
- {"op":"update_page","pageId":"…","changes":{"title":"…"}} ／ {"op":"remove_page","pageId":"…"}
- {"op":"update_theme","changes":{"colors":{"primary":"#RRGGBB"}}}
- {"op":"set_navigation","items":[{"id":"…","label":"…","pageId":"…"}]}
セクションの props は部品カタログに従う：
${Object.entries(SECTION_CATALOG)
  .map(([k, v]) => `- ${k}: ${v}`)
  .join('\n')}
CTA は {"label":"…","action":{"type":"page","pageId":"…"}}（type は page|url|tel|email|section）。

出力形式：
{"status":"ok","summary":"変更の要約（1文）","targets":["…"],"ops":[…]}
または {"status":"needs_input","questions":["…"]} または {"status":"refused","reason":"…"}`;
  const user = `### 依頼
${input.instruction}

### 編集対象
${input.scope?.length ? input.scope.join(', ') : 'サイト全体（依頼に関係する箇所だけ）'}

### 変更してよい項目
${input.allowedPaths?.length ? input.allowedPaths.join(', ') : '編集対象の中すべて'}

### 言語
説明（summary）・確認の質問（questions）・断る理由（reason）：${LOCALE_NAME[responseLocale]}
サイトの文章（見出し・本文・ボタンなど）：${LOCALE_NAME[contentLocale]}

### 事業情報
${factsBlock(input.facts)}

### 現在の設計
${JSON.stringify(outline(input.doc))}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** 不正な出力への再依頼（1回まで） */
export function repairMessage(problems: string[]): ChatMessage {
  return {
    role: 'user',
    content: `出力に次の問題がありました。問題を直し、同じ形式の JSON だけを出力し直してください。\n${problems
      .slice(0, 12)
      .map((p) => `- ${p}`)
      .join('\n')}`,
  };
}

/** 指示文の区切りを読む（模擬の応答と評価で使う） */
export function readSection(content: string, title: string): string {
  const m = content.match(new RegExp(`### ${title}\\n([\\s\\S]*?)(?=\\n### |$)`));
  return m ? m[1]!.trim() : '';
}

/** 翻訳：原文（既定の言語）の項目を、指定の言語の自然な文にする。数・型番・社名は変えず、事実を足さない */
export function translateMessages(input: {
  lang: 'ja' | 'en' | 'ko';
  sourceLang: 'ja' | 'en' | 'ko';
  fields: { key: string; value: string | string[]; kind: string }[];
  glossary: { term: string; mode: 'keep' | 'fixed'; translation?: string }[];
  facts: FactInput[];
}): ChatMessage[] {
  const system = `【翻訳】あなたは企業サイトの翻訳者です。${LOCALE_NAME[input.sourceLang]}のサイトの文章を、${LOCALE_NAME[input.lang]}の自然なサイトの文章にします。

規則：
- 出力は JSON だけ。{"status":"ok","translations":{"<key>":"訳", …}}。キーは入力のキーをそのまま使う。
- kind が list の項目は、同じ数の文字列の配列で返す。multiline は改行を保つ。
- 会社名・正式な製品名・型番・数値・単位・登録商標は原文のまま（用語の扱いの指定があればそれに従う）。
- 原文にない事実（価格・料金・提供地域・性能・実績・数値）を足さない。分かりにくい語は自然に言い換えてよいが、意味を変えない。
- 直訳調にしない。見出し・ボタンは短く、行動が伝わる形にする。`;
  const user = `### 用語の扱い
${
  input.glossary.length
    ? input.glossary
        .map((g) =>
          g.mode === 'keep' ? `- ${g.term}：原文のまま` : `- ${g.term} → ${g.translation ?? ''}`,
        )
        .join('\n')
    : '（なし）'
}

### 事業情報（参考。訳に足さない）
${factsBlock(input.facts)}

### 言語
訳す先：${LOCALE_NAME[input.lang]}

### 原文
${JSON.stringify(Object.fromEntries(input.fields.map((f) => [f.key, { kind: f.kind, text: f.value }])))}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
