import type { ScenePreset, SiteLang } from '@mirai/site-schema';
import { z } from 'zod';
import type { FactInput } from '../fact-guard';
import { stripClaims } from '../pipeline';
import {
  FAMILY_GUIDES,
  type FamilyGuide,
  type PageKind,
  type Purpose,
  type SectionType,
} from './guidance';

/**
 * P1 の初稿の構造化した中間の計画（1回目の推論の出力）。事業の目的・訪問者・伝える順序・ページと部品・主な行動・
 * 素材・3D の意図・言語を決める。文章は書かない（2回目以降の推論がページごとに書く）。
 */
const Text = (max: number) => z.string().trim().max(max);
const PageKey = z.string().regex(/^[a-z][a-z0-9_]{0,30}$/);
const SECTION_TYPES = [
  'hero',
  'text',
  'features',
  'specs',
  'cases',
  'cta',
  'contact_form',
  'faq',
] as const;
const PAGE_KINDS = ['home', 'product', 'service', 'case', 'about', 'contact', 'custom'] as const;
const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
/**
 * The page limit of a draft. The planning schema, the grounded plan (`groundPlan` adds a page with a form when there is none) and
 * the time limit of the job (services/ai.ts) share it: when they differ, a full plan needs more time than its job has
 */
export const P1_MAX_PAGES = 6;

export const BriefPlan = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    siteName: Text(60).min(1),
    goal: Text(200).min(1),
    audience: Text(200).min(1),
    primaryAction: z.enum(['inquiry', 'document_request', 'reservation']),
    family: z.enum(['product_turntable', 'scroll_explainer', 'spatial_exhibit']),
    scene: z.object({
      subject: Text(60).min(1),
      lighting: z.enum(['studio', 'warm', 'cool', 'dramatic', 'daylight']).optional(),
      material: Text(80).optional(),
      motion: Text(160).optional(),
    }),
    /** 伝える順序（重要な順） */
    messages: z.array(Text(160).min(1)).min(1).max(6),
    pages: z
      .array(
        z.object({
          key: PageKey,
          kind: z.enum(PAGE_KINDS),
          title: Text(60).optional(),
          purpose: Text(200).optional(),
          sections: z.array(z.enum(SECTION_TYPES)).min(1).max(8),
          /** このページに載せる事業情報のキー */
          facts: z.array(z.string().max(120)).max(20).optional(),
        }),
      )
      .min(1)
      .max(P1_MAX_PAGES),
    cta: z.object({ label: Text(40).min(1) }),
    theme: z
      .object({
        primary: Hex.optional(),
        secondary: Hex.optional(),
        headingFont: z.enum(['gothic', 'mincho', 'rounded']).optional(),
      })
      .optional(),
    /** 足りない事業情報（利用者に確かめること。説明の言語で） */
    missingInfo: z.array(Text(200).min(1)).max(6).optional(),
  }),
  z.object({
    status: z.literal('needs_input'),
    questions: z.array(Text(200).min(1)).min(1).max(3),
  }),
]);
export type BriefPlan = z.infer<typeof BriefPlan>;
export type BriefPlanOk = Extract<BriefPlan, { status: 'ok' }>;

/** 評価・製品から渡す素材（名前・種類・権利の確認の状態。中身は渡さない） */
export interface AssetHint {
  kind: 'glb' | 'image' | 'logo' | 'other';
  name: string;
  rightsConfirmed: boolean;
}

/** 計画から決めたページの骨組み（文章を書く推論に渡し、出力を合わせる） */
export interface PageSkeleton {
  key: string;
  kind: PageKind;
  title?: string;
  purpose?: string;
  sections: SectionType[];
  /** このページに必ず載せる確認済みの事業情報 */
  facts: FactInput[];
  home: boolean;
  scene?: {
    preset: ScenePreset;
    subject: string;
    lighting: FamilyGuide['lighting'];
  };
}

export interface GroundedPlan {
  plan: BriefPlanOk;
  family: FamilyGuide;
  purpose: Purpose;
  pages: PageSkeleton[];
  /** フォームを置くページの key（主ボタンの行き先） */
  formKey: string;
  /** 利用者に示すこと（素材の不足・事実の不足・未確認の事実を除いたこと） */
  notes: string[];
  /** 記録用：計画から変えたこと（評価の分析に使う） */
  adjustments: string[];
}

/** 確認済みなら必ずどこかに載せる事業情報の種類（訪問者の判断の材料） */
const MUST_SHOW = new Set(['pricing', 'offering', 'location', 'contact', 'proof']);

const NOTE = {
  glbMissing: {
    ja: (s: string) =>
      `3D の演出は仮の形で表示しています。「${s}」の 3D モデル（GLB）を素材に追加すると、実物の形で表示されます。`,
    en: (s: string) =>
      `The 3D scene uses a placeholder shape. Add a 3D model (GLB) of “${s}” to show the real product.`,
    ko: (s: string) =>
      `3D 연출은 임시 형태로 표시됩니다. 「${s}」의 3D 모델(GLB)을 소재에 추가하면 실제 형태로 표시됩니다.`,
  },
  rightsUnconfirmed: {
    ja: (n: string) => `素材「${n}」は利用の権利が未確認です。公開の前に確認してください。`,
    en: (n: string) =>
      `The usage rights of “${n}” are not confirmed. Please confirm before publishing.`,
    ko: (n: string) => `소재 「${n}」의 이용 권리가 확인되지 않았습니다. 공개 전에 확인해 주세요.`,
  },
  logoMissing: {
    ja: 'ロゴの画像を素材に追加すると、ヘッダーに表示できます。',
    en: 'Add your logo image to show it in the header.',
    ko: '로고 이미지를 소재에 추가하면 헤더에 표시할 수 있습니다.',
  },
  missingInfo: {
    ja: (s: string) => `次の事業情報があると、より具体的な文章にできます：${s}`,
    en: (s: string) => `These business details would make the copy more specific: ${s}`,
    ko: (s: string) => `다음 사업 정보가 있으면 더 구체적인 문장으로 만들 수 있습니다: ${s}`,
  },
  unverified: {
    ja: (s: string) => `未確認の事業情報（${s}）は載せていません。確認すると載せられます。`,
    en: (s: string) =>
      `Unverified business details (${s}) were left out. Verify them to include them.`,
    ko: (s: string) =>
      `확인되지 않은 사업 정보(${s})는 넣지 않았습니다. 확인하면 넣을 수 있습니다.`,
  },
} as const;

const SEP = { ja: '、', en: ', ', ko: ', ' } as const;

/**
 * 計画を事業情報・素材・設計の知見に合わせる（決定的。推論しない）：
 * - 載せる事業情報は確認済みだけ。確認済みの価格・仕様・所在地・連絡先・実績は、割り当てがなければ割り当てる
 * - トップ（最初に hero）・フォームのページ（主な行動の目的）・3 ページ以上を保証する
 * - 3D の演出はトップに、計画の系統で置く。照明は計画、なければ系統の既定
 * - 素材の不足・権利の未確認・事業情報の不足を、利用者への注記にする
 */
export function groundPlan(
  planIn: BriefPlanOk,
  facts: FactInput[],
  assets: AssetHint[],
  responseLocale: SiteLang,
): GroundedPlan {
  let plan = planIn;
  const family = FAMILY_GUIDES[plan.family];
  const purpose = plan.primaryAction;
  const adjustments: string[] = [];
  const notes: string[] = [];
  const verified = new Map(facts.filter((f) => f.status === 'verified').map((f) => [f.key, f]));

  // ページ：key の重複を除き、トップを先頭に
  const seen = new Set<string>();
  let pages = plan.pages.filter((p) => (seen.has(p.key) ? false : (seen.add(p.key), true)));
  let homeIdx = pages.findIndex((p) => p.kind === 'home');
  if (homeIdx < 0) homeIdx = 0;
  const home = { ...pages[homeIdx]!, kind: 'home' as const };
  pages = [
    home,
    ...pages
      .filter((_, i) => i !== homeIdx)
      .map((p) => ({ ...p, kind: p.kind === 'home' ? ('custom' as const) : p.kind })),
  ];
  if (home.sections[0] !== 'hero') {
    home.sections = ['hero', ...home.sections.filter((s) => s !== 'hero')];
    adjustments.push('トップの先頭に hero を置いた');
  }
  // 計画の文（目的・伝える要点・ページの名前と目的）から裏付けのない価格・実績を除く。計画の推論には未確認の事実も
  // 「未確認」として見せるが、ページの推論はこの文を読むので、ここで落とさないと未確認の事実が文章に入る（手元の実モデルの
  // 開発用の課題 D01 で、計画の要点を経て「120社の実績」がページに入り、最後の検査で初稿ごと保存できなかった）
  const removedClaims: string[] = [];
  const clean = (t: string | undefined): string | undefined => {
    if (!t) return t;
    const r = stripClaims(t, facts);
    removedClaims.push(...r.removed.map((v) => v.claim), ...r.remaining.map((v) => v.claim));
    return r.remaining.length ? undefined : (r.value as string);
  };
  const goal = clean(plan.goal) ?? '';
  const messages = plan.messages.map(clean).filter((m): m is string => !!m);
  pages = pages.map((p) => {
    const { title, purpose: pagePurpose, ...rest } = p;
    const t = clean(title);
    const u = clean(pagePurpose);
    return { ...rest, ...(t ? { title: t } : {}), ...(u ? { purpose: u } : {}) };
  });
  if (removedClaims.length)
    adjustments.push(
      `計画の文から裏付けのない主張を除いた: ${[...new Set(removedClaims)].join(', ')}`,
    );
  plan = { ...plan, goal, messages };

  // フォームのページ
  let form = pages.find((p) => p.sections.includes('contact_form'));
  if (!form) {
    const g = family.pages.find((p) => p.sections.includes('contact_form'))!;
    // 計画に問い合わせのページ（フォームなし）があれば、そこにフォームを置く。別のページを足すと、同じ名前の
    // ページとメニューが 2 つになる（手元の実モデルの開発用の課題 D12 で見つけた）。そのページの主ボタンの段
    // （cta）は自分自身への案内になるので外す
    const contact = pages.find((p, i) => i > 0 && p.kind === g.kind);
    // A full plan has no room for one more page (P1_MAX_PAGES): the form goes on a page about the business, or on the last page
    const others = pages.slice(1).reverse();
    const full =
      pages.length < P1_MAX_PAGES
        ? undefined
        : (others.find((p) => p.kind === 'about') ??
          others.find((p) => p.kind === 'custom') ??
          others[0]);
    const existing = contact ?? full;
    if (existing) {
      existing.sections = [...existing.sections.filter((s) => s !== 'cta'), 'contact_form'];
      form = existing;
      adjustments.push(
        contact
          ? `問い合わせのページ（${existing.key}）にフォームを置いた`
          : `ページの数が上限（${P1_MAX_PAGES}）なので、今あるページ（${existing.key}）にフォームを置いた`,
      );
    } else {
      const key = seen.has(g.key) ? `${g.key}_form` : g.key;
      form = { key, kind: g.kind, sections: [...g.sections] };
      pages.push(form);
      seen.add(key);
      adjustments.push(`フォームのページ（${key}）を足した`);
    }
  }
  // 3 ページ以上（トップ・内容・行動）
  for (const g of family.pages) {
    if (pages.length >= 3) break;
    if (pages.some((p) => p.kind === g.kind) || seen.has(g.key)) continue;
    pages.splice(pages.length - 1, 0, { key: g.key, kind: g.kind, sections: [...g.sections] });
    seen.add(g.key);
    adjustments.push(`ページ（${g.key}）を足した`);
  }

  // 事業情報：確認済みだけを割り当て、未確認を除いたことを示す
  const unverifiedAsked = new Set<string>();
  const assigned = new Map<string, FactInput[]>();
  const used = new Set<string>();
  for (const p of pages) {
    const list: FactInput[] = [];
    for (const k of p.facts ?? []) {
      const f = verified.get(k);
      if (f && !used.has(k)) {
        list.push(f);
        used.add(k);
      } else if (!f && facts.some((x) => x.key === k && x.status === 'unverified'))
        unverifiedAsked.add(k);
    }
    assigned.set(p.key, list);
  }
  for (const f of verified.values()) {
    if (used.has(f.key) || !MUST_SHOW.has(f.category)) continue;
    const to = f.category === 'contact' || f.category === 'location' ? form.key : pages[0]!.key;
    assigned.get(to)!.push(f);
    used.add(f.key);
    adjustments.push(`確認済みの ${f.key} を ${to} に割り当てた`);
  }
  const unverifiedAll = facts.filter((f) => f.status === 'unverified');
  if (unverifiedAll.length)
    notes.push(
      NOTE.unverified[responseLocale](
        unverifiedAll
          .slice(0, 4)
          .map((f) => f.label)
          .join(SEP[responseLocale]),
      ),
    );
  if (unverifiedAsked.size)
    adjustments.push(`未確認の事実を除いた: ${[...unverifiedAsked].join(', ')}`);

  // 素材
  const glb = assets.filter((a) => a.kind === 'glb');
  if (!glb.length) notes.push(NOTE.glbMissing[responseLocale](plan.scene.subject));
  for (const a of assets.filter((x) => !x.rightsConfirmed))
    notes.push(NOTE.rightsUnconfirmed[responseLocale](a.name));
  if (!assets.some((a) => a.kind === 'logo')) notes.push(NOTE.logoMissing[responseLocale]);
  if (plan.missingInfo?.length)
    notes.push(NOTE.missingInfo[responseLocale](plan.missingInfo.join(SEP[responseLocale])));

  // 3D の演出はトップと、扱う商品・サービスの最初のページに置く（P0 と同じ。製品のページで製品を見せ、
  // 「製品だけ回転を半分に」のようなページごとの部分編集（R02）の対象になる）
  const offering = pages.findIndex(
    (p, i) => i > 0 && (p.kind === 'product' || p.kind === 'service'),
  );
  const skeletons: PageSkeleton[] = pages.map((p, i) => ({
    key: p.key,
    kind: p.kind,
    ...(p.title ? { title: p.title } : {}),
    ...(p.purpose ? { purpose: p.purpose } : {}),
    sections: p.sections,
    facts: assigned.get(p.key) ?? [],
    home: i === 0,
    ...(i === 0 || i === offering
      ? {
          scene: {
            preset: family.preset,
            subject: plan.scene.subject,
            lighting: plan.scene.lighting ?? family.lighting,
          },
        }
      : {}),
  }));
  return { plan, family, purpose, pages: skeletons, formKey: form.key, notes, adjustments };
}

/** 事業情報の値が文章に載っているか（そのまま、または値の中の数・語がすべて現れる） */
export function factShown(value: string, text: string): boolean {
  const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const t = norm(text);
  if (t.includes(norm(value))) return true;
  const tokens = value
    .normalize('NFKC')
    .split(/[\s、。,，/（）()「」・:：]+/)
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x.length >= 2);
  return tokens.length > 0 && tokens.every((x) => t.includes(x.replace(/\s+/g, '')));
}
