/**
 * "Make me a website": (1) the look and the pages, (2) the copy of all pages at once, (3) the site, made by rules.
 *
 * The result goes through the checks every other draft goes through (plan.ts, fact-guard.ts and the schema of the
 * document), and every call counts towards the same budget. A watcher is told after each step, with the site as
 * far as it is, so that the person who asked sees it grow.
 */
import {
  applyOps,
  diffDocuments,
  newId,
  type EditOp,
  type Scene,
  type SiteDocument,
} from '@mirai/site-schema';
import { TYPE } from '@/templates';
import { lookColors, lookDetail, lookHome, lookStyles } from '@/templates/looks';
import { sayIn } from '@/templates/scenes';
import { findUnsupportedClaims, type FactInput } from '../fact-guard';
import {
  call,
  emptyTotals,
  interpretSitePlan,
  invalid,
  type Interpreted,
  type Outcome,
  type PipelineOptions,
  type Totals,
} from '../pipeline';
import type { PlanSection } from '../plan';
import { mapLimit } from '../p1/draft';
import { repairMessage } from '../prompts';
import { AiError, extractJson } from '../provider';
import { pageMessages, readPage, type PageCopy } from './copy';
import {
  outlineMessages,
  readOutline,
  type DesignInput,
  type Outline,
  type OutlinePage,
} from './outline';

export interface DraftProgress {
  step: 'look' | 'write' | 'build';
  siteName?: string;
  /** The pages of the site and whether their copy is written. */
  pages?: { title: string; done: boolean }[];
  /** The site as far as it is. */
  document?: SiteDocument;
}

export interface DesignDraftOptions extends PipelineOptions, Omit<DesignInput, 'facts'> {
  pageConcurrency?: number;
  onProgress?: (p: DraftProgress) => void | Promise<void>;
}

/**
 * What people write about their own business in the request is given, like the facts they confirmed. Only the prices
 * and claims they wrote count, not every number in the text.
 */
export function givenIn(brief: string): FactInput[] {
  return findUnsupportedClaims([{ path: 'brief', text: brief }], []).map((c, i) => ({
    key: `brief.${i + 1}`,
    category: c.kind === 'price' ? 'pricing' : 'proof',
    label: '依頼文',
    value: c.claim,
    status: 'verified',
  }));
}

/** The parts of the site that stay the same while its copy comes in. */
interface Frame {
  /** The 3D of the pages that open with a view. */
  scenes: Map<string, Scene>;
  /** IDs of the sections of each page. */
  ids: Map<string, string[]>;
}
function frameOf(outline: Outline, lang: DesignInput['contentLocale']): Frame {
  const ids = new Map(outline.pages.map((p) => [p.key, p.sections.map(() => newId('section'))]));
  const home = outline.pages[0]!;
  // The last section stands on its own below the 3D that follows the text
  const sectionIds = ids.get('home')!.filter((_, i) => home.sections[i] !== 'cta');
  const input = {
    color: outline.color,
    dark: outline.dark,
    subjects: outline.subjects,
    say: sayIn(lang),
    sectionIds,
  };
  const scenes = outline.pages
    .filter((p) => p.view)
    .map((p): [string, Scene] => [
      p.key,
      {
        id: newId('scene'),
        ...(p.home
          ? { alt: outline.alt, ...lookHome(outline.look, input, outline.show) }
          : { alt: p.title, ...lookDetail(outline.look, input) }),
      },
    ]);
  return { ids, scenes: new Map(scenes) };
}

type Built = Extract<Interpreted, { status: 'applied' }>;

/** Turns the look and the copy into edit operations on the draft. Pages without copy show their heading. */
function build(
  outline: Outline,
  frame: Frame,
  copies: Map<string, PageCopy>,
  opts: DesignDraftOptions,
  facts: FactInput[],
): Built | { problems: string[] } {
  const waiting = (p: OutlinePage): PlanSection[] =>
    p.home
      ? [{ type: 'hero', props: { heading: outline.headline } }]
      : p.view
        ? [{ type: 'hero', props: { heading: p.title } }]
        : [{ type: 'text', props: { heading: p.title, body: outline.siteName } }];
  const shown = new Map<string, number[]>();
  const below = outline.pages.find((p) => p.form);
  const said = below ? (copies.get(below.key)?.sections ?? []) : [];
  const pages = outline.pages.flatMap((p) => {
    if (p.form) return [];
    const copy = copies.get(p.key);
    const sections = copy?.sections ?? waiting(p);
    shown.set(
      p.key,
      sections.flatMap((s, i) => (s ? [i] : [])),
    );
    return {
      key: p.key,
      title: p.title,
      slug: p.home ? '' : p.key.replaceAll('_', '-'),
      kind: p.kind,
      ...(copy?.description ? { description: copy.description } : {}),
      sections: sections.filter((s) => s !== null),
    };
  });
  const { title, heading, body, purpose } = outline.contact;
  // The form has no place in the outline
  shown.set('contact', [-1, ...said.flatMap((s, i) => (s ? [i] : []))]);
  const plan = {
    status: 'ok',
    siteName: outline.siteName,
    pages: [
      ...pages,
      {
        key: 'contact',
        title,
        slug: 'contact',
        kind: 'contact',
        sections: [
          { type: 'contact_form', props: { heading, body: body || undefined, purpose } },
          ...said.filter((s) => s !== null),
        ],
      },
    ],
  };
  const r = interpretSitePlan(plan, { ...opts, facts });
  if ('problems' in r) return r;
  if (r.status !== 'applied') return { problems: ['設計案を読めません'] };

  // The plan knows nothing of looks: give its sections their place in one
  const colors = lookColors(outline.look, outline.color, outline.dark);
  const homeId = r.document.pages.find((p) => p.slug === '')!.id;
  const keyOf = new Map(
    r.document.pages.map((p) => [p.id, p.id === homeId ? 'home' : p.slug.replaceAll('-', '_')]),
  );
  const added = new Map<string, number>();
  const ops = r.ops.flatMap((op): EditOp[] => {
    // The 3D is set below
    if (op.op === 'set_scene' || op.op === 'update_theme') return [];
    // The menu calls the home page what the page is called
    if (op.op === 'set_navigation') {
      const label = (pageId: string) => r.document.pages.find((p) => p.id === pageId)!.title;
      return [{ ...op, items: op.items.map((n) => ({ ...n, label: label(n.pageId) })) }];
    }
    if (op.op !== 'add_section') return [op];
    const key = keyOf.get(op.pageId)!;
    const n = added.get(key) ?? 0;
    added.set(key, n + 1);
    const index = shown.get(key)?.[n];
    const types = (r.document.pages.find((p) => p.id === op.pageId)?.sections ?? []).map(
      (s) => s.type as Parameters<typeof lookStyles>[1][number],
    );
    // Beside the 3D that follows the text there is room for one column only
    const arranged = key === 'home' && outline.show === 'scroll' ? 'story' : outline.look;
    const style = lookStyles(arranged, types, {
      home: key === 'home',
      surface: colors.surface,
    })[n];
    return [
      {
        ...op,
        section: {
          ...op.section,
          id: (index === undefined ? undefined : frame.ids.get(key)?.[index]) ?? op.section.id,
          ...(style ? { style } : {}),
        },
      },
    ];
  });
  const here = new Set((shown.get('home') ?? []).map((i) => frame.ids.get('home')![i]!));
  for (const p of r.document.pages) {
    const found = frame.scenes.get(keyOf.get(p.id)!);
    if (!found) continue;
    const { steps, ...scene } = found;
    ops.push({
      op: 'set_scene',
      pageId: p.id,
      scene: {
        ...scene,
        ...(steps ? { steps: steps.filter((s) => !s.sectionId || here.has(s.sectionId)) } : {}),
      },
    });
  }
  ops.push({
    op: 'update_theme',
    changes: { colors, typography: { ...TYPE[outline.look] }, radius: 28, spacing: 'airy' },
  });
  const applied = applyOps(opts.doc, ops);
  return {
    ...r,
    ops,
    document: applied.document,
    changes: diffDocuments(opts.doc, applied.document),
    targets: applied.targets,
    summary: outline.reply || r.summary,
  };
}

const MISSING = {
  ja: (l: string[]) => `公開の前に足すとよい情報：${l.join('、')}`,
  en: (l: string[]) => `Worth adding before you publish: ${l.join(', ')}`,
  ko: (l: string[]) => `공개 전에 추가하면 좋은 정보: ${l.join(', ')}`,
} as const;
const UNREADABLE = ['JSON として読めません'];

export async function runDesignDraft(opts: DesignDraftOptions): Promise<Outcome> {
  const totals: Totals = emptyTotals();
  const maxRepairs = opts.maxRepairs ?? 1;
  const facts = [...opts.facts, ...givenIn(opts.brief)];
  const input: DesignInput = opts;

  await opts.onProgress?.({ step: 'look' });
  const messages = outlineMessages(input);
  const first = { ...opts, maxTokens: Math.min(opts.maxTokens, 2000) };
  let outline: Outline | null = null;
  let problems: string[] = [];
  for (let attempt = 0; attempt <= maxRepairs && !outline; attempt++) {
    const text = await call(first, messages, 'site_outline', totals);
    messages.push({ role: 'assistant', content: text });
    let read;
    try {
      read = readOutline(extractJson(text), opts.contentLocale);
    } catch {
      read = { problems: UNREADABLE };
    }
    if ('questions' in read) return { status: 'needs_input', questions: read.questions, totals };
    if ('outline' in read) outline = read.outline;
    else {
      problems = read.problems;
      messages.push(repairMessage(problems));
    }
  }
  if (!outline) throw invalid(problems, totals);

  const plan = outline;
  const frame = frameOf(plan, opts.contentLocale);
  const copies = new Map<string, PageCopy>();
  const report = async (step: DraftProgress['step']) => {
    if (!opts.onProgress) return;
    const built = build(plan, frame, copies, opts, facts);
    await opts.onProgress({
      step,
      siteName: plan.siteName,
      pages: plan.pages.map((p) => ({ title: p.title, done: copies.has(p.key) })),
      ...('document' in built ? { document: built.document } : {}),
    });
  };
  await report('write');

  const perPage = { ...opts, maxTokens: Math.min(opts.maxTokens, 3000) };
  const write = async (page: OutlinePage, signal: AbortSignal) => {
    const talk = pageMessages(input, plan, page);
    let wrong: string[] = [];
    for (let attempt = 0; attempt <= maxRepairs; attempt++) {
      const text = await call({ ...perPage, signal }, talk, 'page_copy', totals);
      talk.push({ role: 'assistant', content: text });
      try {
        const read = readPage(extractJson(text), opts.brief, page, plan, facts, opts.contentLocale);
        wrong = read.problems;
        if (wrong.length === 0) {
          copies.set(page.key, read.copy);
          await report('write');
          return;
        }
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err;
        wrong = UNREADABLE;
      }
      talk.push(repairMessage(wrong));
    }
    throw invalid(
      wrong.map((w) => `${page.key}: ${w}`),
      totals,
    );
  };
  try {
    await mapLimit(plan.pages, opts.pageConcurrency ?? 3, write, opts.signal);
  } catch (err) {
    if (err instanceof AiError) err.usage = totals;
    throw err;
  }

  await opts.onProgress?.({
    step: 'build',
    siteName: plan.siteName,
    pages: plan.pages.map((p) => ({ title: p.title, done: true })),
  });
  const built = build(plan, frame, copies, opts, facts);
  if ('problems' in built) throw invalid(built.problems, totals);
  const missing = new Set([...[...copies.values()].flatMap((c) => c.unknown), ...plan.missing]);
  return {
    ...built,
    notes: [
      ...built.notes,
      ...(missing.size ? [MISSING[opts.responseLocale]([...missing].slice(0, 5))] : []),
    ],
    totals,
  };
}
