import type { SiteLang } from '@mirai/site-schema';
import type { FactInput } from '../fact-guard';
import {
  call,
  emptyTotals,
  interpretSitePlan,
  invalid,
  issuesOf,
  type Outcome,
  type PipelineOptions,
  type Totals,
} from '../pipeline';
import { PlanPage } from '../plan';
import { repairMessage } from '../prompts';
import { AiError, extractJson } from '../provider';
import {
  BriefPlan,
  factShown,
  groundPlan,
  type AssetHint,
  type GroundedPlan,
  type PageSkeleton,
} from './brief-plan';
import { readablePrimary } from './guidance';
import { pageMessages, planMessages } from './prompts';

export interface P1DraftOptions extends PipelineOptions {
  brief: string;
  currentSiteName: string;
  contentLocale: SiteLang;
  responseLocale: SiteLang;
  assets?: AssetHint[];
  /** ページの文章の推論を同時にいくつ送るか（推論サービスでは待ち時間が短くなる。原価は同じ） */
  pageConcurrency?: number;
  /** 計画・ページの推論の出力の上限（押さえる原価の上限も下がる） */
  planMaxTokens?: number;
  pageMaxTokens?: number;
  /** 記録用：計画・骨組み・調整（評価の分析） */
  onTrace?: (t: P1DraftTrace) => void;
}

export interface P1DraftTrace {
  plan: unknown;
  pages: PageSkeleton[];
  formKey: string;
  adjustments: string[];
  pageProblems: Record<string, string[][]>;
}

const HARD = {
  ja: { heading: 40, cta: 20 },
  en: { heading: 80, cta: 30 },
  ko: { heading: 40, cta: 20 },
} as const;

/** 同時に limit 件まで実行する（最初の失敗で残りを止める） */
export async function mapLimit<T, R>(
  xs: T[],
  limit: number,
  fn: (x: T, signal: AbortSignal) => Promise<R>,
  parent?: AbortSignal,
): Promise<R[]> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  parent?.addEventListener('abort', onAbort, { once: true });
  const out: R[] = new Array(xs.length);
  let next = 0;
  let failed: unknown = null;
  const worker = async () => {
    while (next < xs.length && !failed) {
      const i = next++;
      try {
        out[i] = await fn(xs[i]!, ctrl.signal);
      } catch (err) {
        if (!failed) failed = err;
        ctrl.abort();
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, xs.length)) }, worker));
  } finally {
    parent?.removeEventListener('abort', onAbort);
  }
  if (failed) throw failed;
  return out;
}

const texts = (v: unknown): string[] => {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(texts);
  if (v && typeof v === 'object')
    return Object.entries(v).flatMap(([k, x]) => (k === 'to' || k === 'type' ? [] : texts(x)));
  return [];
};

export function scriptProblem(lang: SiteLang, headings: string): string | null {
  if (!headings.trim()) return null;
  if (lang === 'en' && /[぀-ヿ가-힣]/.test(headings))
    return '見出しを英語で書いてください（日本語・韓国語の文字が混ざっています）';
  if (lang === 'ja' && !/[぀-ヿ一-鿿]/.test(headings)) return '見出しを日本語で書いてください';
  if (lang === 'ko' && !/[가-힣]/.test(headings)) return '見出しを韓国語で書いてください';
  return null;
}

/**
 * ページの文章の出力を骨組みに合わせる。サーバーが決めること（key・種類・slug・フォームの目的・主ボタンの行き先・
 * 3D の系統と照明）は上書きし、文章の問題（部品の並び・長さ・言語・載せるべき事実）は再依頼の問題として返す
 */
export function conformPage(
  raw: unknown,
  sk: PageSkeleton,
  g: GroundedPlan,
  lang: SiteLang,
): { page?: PlanPage; problems: string[]; missingFacts: FactInput[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return { problems: ['ページを JSON オブジェクトで返してください'], missingFacts: [] };
  const r = { ...(raw as Record<string, unknown>) };
  const keys = new Set(g.pages.map((p) => p.key));
  r.key = sk.key;
  r.kind = sk.kind;
  if (typeof r.title !== 'string' || !r.title.trim()) r.title = sk.title ?? sk.key;
  r.slug = sk.home
    ? ''
    : typeof r.slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(r.slug)
      ? r.slug
      : sk.key.replace(/_/g, '-');
  const sections = Array.isArray(r.sections) ? (r.sections as Record<string, unknown>[]) : [];
  const types = sections.map((s) => (s && typeof s === 'object' ? s.type : undefined));
  if (types.join(',') !== sk.sections.join(','))
    return {
      problems: [
        `sections の type を「${sk.sections.join(', ')}」の順にすべて書いてください（今は「${types.join(', ')}」）`,
      ],
      missingFacts: [],
    };
  const validTo = (to: unknown) =>
    typeof to === 'string' &&
    ((to.startsWith('page:') && keys.has(to.slice(5))) || /^(tel:|mailto:|https?:\/\/)/.test(to));
  r.sections = sections.map((s) => {
    const props = { ...((s.props as Record<string, unknown>) ?? {}) };
    if (s.type === 'contact_form') props.purpose = g.purpose;
    if (s.type === 'hero') {
      const c = props.primaryCta as { label?: unknown; to?: unknown } | undefined;
      const label = typeof c?.label === 'string' && c.label.trim() ? c.label : g.plan.cta.label;
      // トップの主ボタンは主な行動へ（ほかのページは行き先が正しければそのまま）
      props.primaryCta = {
        label,
        to: sk.home || !validTo(c?.to) ? `page:${g.formKey}` : c!.to,
      };
      const c2 = props.secondaryCta as { to?: unknown } | undefined;
      if (c2 && !validTo(c2.to)) delete props.secondaryCta;
    }
    if (s.type === 'cta') {
      const c = props.primary as { label?: unknown; to?: unknown } | undefined;
      props.primary = {
        label: typeof c?.label === 'string' && c.label.trim() ? c.label : g.plan.cta.label,
        to: validTo(c?.to) ? c!.to : `page:${g.formKey}`,
      };
      const c2 = props.secondary as { to?: unknown } | undefined;
      if (c2 && !validTo(c2.to)) delete props.secondary;
    }
    return { ...s, props };
  });
  if (sk.scene) {
    const sc = (r.scene ?? {}) as Record<string, unknown>;
    const scene: Record<string, unknown> = {
      preset: sk.scene.preset,
      subject:
        typeof sc.subject === 'string' && sc.subject.trim()
          ? sc.subject.slice(0, 60)
          : sk.scene.subject.slice(0, 60),
      lighting: sk.scene.lighting,
    };
    if (sk.scene.preset === 'scroll_explainer' && Array.isArray(sc.steps))
      scene.steps = sc.steps.filter((x) => typeof x === 'string' && x.trim()).slice(0, 5);
    if (sk.scene.preset === 'spatial_exhibit') {
      const hs = Array.isArray(sc.hotspots) ? (sc.hotspots as Record<string, unknown>[]) : [];
      const others = g.pages.filter((p) => !p.home).map((p) => p.key);
      scene.hotspots = hs
        .filter((h) => h && typeof h.label === 'string' && h.label.trim())
        .slice(0, 4)
        .map((h, i) => ({
          label: h.label,
          to: validTo(h.to) ? h.to : `page:${others[i % others.length] ?? g.formKey}`,
        }));
    }
    r.scene = scene;
  } else delete r.scene;

  const parsed = PlanPage.safeParse(r);
  if (!parsed.success) return { problems: issuesOf(parsed.error), missingFacts: [] };
  const page = parsed.data;
  const problems: string[] = [];
  const lim = HARD[lang];
  for (const s of page.sections) {
    const p = s.props as Record<string, unknown>;
    if (typeof p.heading === 'string' && s.type === 'hero' && p.heading.length > lim.heading)
      problems.push(
        `hero の heading を ${lim.heading} 文字以内にしてください（今は ${p.heading.length} 文字）`,
      );
    for (const k of ['primaryCta', 'secondaryCta', 'primary', 'secondary']) {
      const c = p[k] as { label?: string } | undefined;
      if (c?.label && c.label.length > lim.cta)
        problems.push(`ボタンの文「${c.label}」を ${lim.cta} 文字以内にしてください`);
    }
  }
  const headings = [
    page.title,
    ...page.sections.map((s) => (s.props as { heading?: string }).heading ?? ''),
  ].join(' ');
  const sp = scriptProblem(lang, headings);
  if (sp) problems.push(sp);
  const all = texts(page).join('\n');
  const missingFacts = sk.facts.filter((f) => !factShown(f.value, all));
  for (const f of missingFacts)
    problems.push(`このページに確認済みの「${f.label}: ${f.value}」を、値をそのまま載せてください`);
  return { page, problems, missingFacts };
}

const MISSING_NOTE = {
  ja: (s: string) =>
    `確認済みの事業情報（${s}）を文章に入れられませんでした。必要なら手で足してください。`,
  en: (s: string) =>
    `Some verified business details (${s}) could not be placed in the copy. Add them manually if needed.`,
  ko: (s: string) =>
    `확인된 사업 정보(${s})를 문장에 넣지 못했습니다. 필요하면 직접 추가해 주세요.`,
} as const;

/**
 * P1 の初稿：(1) 構造化した計画 → (2) 事業情報・素材・設計の知見に合わせた骨組み（決定的）→ (3) ページごとの文章
 * → (4) P0 と同じ検証（設計スキーマ・裏付けのない主張・編集操作の適用）。推論はすべて同じ予算（原価の押さえ）で数える
 */
export async function runDraftP1(opts: P1DraftOptions): Promise<Outcome> {
  const totals: Totals = emptyTotals();
  const maxRepairs = opts.maxRepairs ?? 1;
  const assets = opts.assets ?? [];
  const planOpts = { ...opts, maxTokens: Math.min(opts.maxTokens, opts.planMaxTokens ?? 1500) };
  const messages = planMessages({
    brief: opts.brief,
    facts: opts.facts,
    assets,
    currentSiteName: opts.currentSiteName,
    contentLocale: opts.contentLocale,
    responseLocale: opts.responseLocale,
  });
  let grounded: GroundedPlan | null = null;
  let problems: string[] = [];
  let planRaw: unknown = null;
  for (let attempt = 0; attempt <= maxRepairs && !grounded; attempt++) {
    const text = await call(planOpts, messages, 'brief_plan', totals);
    messages.push({ role: 'assistant', content: text });
    let raw: unknown;
    try {
      raw = extractJson(text);
    } catch {
      problems = ['JSON として読めません'];
      messages.push(repairMessage(problems));
      continue;
    }
    const parsed = BriefPlan.safeParse(raw);
    if (!parsed.success) {
      problems = issuesOf(parsed.error);
      messages.push(repairMessage(problems));
      continue;
    }
    if (parsed.data.status === 'needs_input')
      return { status: 'needs_input', questions: parsed.data.questions, totals };
    planRaw = parsed.data;
    grounded = groundPlan(parsed.data, opts.facts, assets, opts.responseLocale);
  }
  if (!grounded) throw invalid(problems, totals);
  const g = grounded;
  const pageProblems: Record<string, string[][]> = {};
  const missingAll: FactInput[] = [];

  const pageOpts = { ...opts, maxTokens: Math.min(opts.maxTokens, opts.pageMaxTokens ?? 2500) };
  const writePage = async (sk: PageSkeleton, signal: AbortSignal): Promise<PlanPage> => {
    const msgs = pageMessages({
      brief: opts.brief,
      grounded: g,
      page: sk,
      facts: opts.facts,
      contentLocale: opts.contentLocale,
      responseLocale: opts.responseLocale,
    });
    let last: ReturnType<typeof conformPage> | null = null;
    for (let attempt = 0; attempt <= maxRepairs; attempt++) {
      const text = await call({ ...pageOpts, signal }, msgs, 'site_page', totals);
      msgs.push({ role: 'assistant', content: text });
      let raw: unknown;
      try {
        raw = extractJson(text);
      } catch {
        (pageProblems[sk.key] ??= []).push(['JSON として読めません']);
        msgs.push(repairMessage(['JSON として読めません']));
        continue;
      }
      last = conformPage(raw, sk, g, opts.contentLocale);
      (pageProblems[sk.key] ??= []).push(last.problems);
      if (last.page && last.problems.length === 0) return last.page;
      msgs.push(repairMessage(last.problems));
    }
    // 載せるべき事実だけが足りないときは、ページを使い、利用者に示す（ほかの問題は失敗）
    if (last?.page && last.problems.length === last.missingFacts.length) {
      missingAll.push(...last.missingFacts);
      return last.page;
    }
    throw invalid(
      (last?.problems ?? ['JSON として読めません']).map((p) => `${sk.key}: ${p}`),
      totals,
    );
  };

  let pages: PlanPage[];
  try {
    pages = await mapLimit(g.pages, opts.pageConcurrency ?? 3, writePage, opts.signal);
  } catch (err) {
    if (err instanceof AiError) err.usage = totals;
    throw err;
  }
  opts.onTrace?.({
    plan: planRaw,
    pages: g.pages,
    formKey: g.formKey,
    adjustments: g.adjustments,
    pageProblems,
  });
  // 主ボタンの白い文字が読める主色にする（同じ色味で暗くする）
  const theme = g.plan.theme && {
    ...g.plan.theme,
    ...(g.plan.theme.primary ? { primary: readablePrimary(g.plan.theme.primary) } : {}),
  };
  const sitePlan = {
    status: 'ok' as const,
    siteName: g.plan.siteName,
    ...(theme ? { theme } : {}),
    pages,
    navigation: pages.map((p) => p.key),
    usedFacts: g.pages.flatMap((p) => p.facts.map((f) => f.key)),
  };
  const r = interpretSitePlan(sitePlan, { ...opts, responseLocale: opts.responseLocale });
  if ('problems' in r) throw invalid(r.problems, totals);
  if (r.status !== 'applied') return { ...r, totals } as Outcome;
  const notes = [...g.notes, ...r.notes];
  if (missingAll.length)
    notes.push(
      MISSING_NOTE[opts.responseLocale](
        missingAll.map((f) => f.label).join(opts.responseLocale === 'ja' ? '、' : ', '),
      ),
    );
  return { ...r, notes, totals };
}
