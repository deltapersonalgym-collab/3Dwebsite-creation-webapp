import {
  applyOps,
  diffDocuments,
  EditError,
  EditOp,
  checkTranslation,
  defaultLang,
  newId,
  partEditViolations,
  sourceHash,
  translationStates,
  type SiteLang,
  type TranslationEntry,
  type Change,
  type IdKind,
  type SiteDocument,
} from '@mirai/site-schema';
import { z } from 'zod';
import {
  changedTexts,
  findUnsupportedClaims,
  flattenTexts,
  type ClaimViolation,
  type FactInput,
} from './fact-guard';
import { compilePlan, PlanError, SitePlan } from './plan';
import { draftMessages, editMessages, repairMessage, translateMessages } from './prompts';
import {
  AiError,
  extractJson,
  type ChatMessage,
  type InferenceProvider,
  type Usage,
} from './provider';
import { outOfScope, SCOPE_REF, withinUserScope } from './scope';
import { AI_TEXT, asResponseLocale, localizedChanges, type ResponseLocale } from './user-text';

export interface Totals extends Usage {
  calls: number;
  latencyMs: number;
}

export type Outcome =
  | {
      status: 'applied';
      ops: EditOp[];
      document: SiteDocument;
      changes: Change[];
      targets: string[];
      summary: string;
      notes: string[];
      totals: Totals;
    }
  | { status: 'needs_input'; questions: string[]; totals: Totals }
  | { status: 'refused'; reason: string; totals: Totals };

/** 合計を除いた結果（合計は呼び出し側で付ける） */
export type Interpreted<Extra = object> =
  | (Outcome extends infer T ? (T extends unknown ? Omit<T, 'totals'> : never) : never)
  | ({ problems: string[] } & Extra);

export interface PipelineOptions {
  provider: InferenceProvider;
  facts: FactInput[];
  doc: SiteDocument;
  signal?: AbortSignal;
  maxTokens: number;
  temperature: number;
  /** 不正な出力のときの再依頼の回数 */
  maxRepairs?: number;
}

export const EditOutput = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    summary: z.string().trim().max(200).default(''),
    targets: z.array(z.string().max(100)).min(1).max(30),
    ops: z.array(z.unknown()).min(1).max(60),
  }),
  z.object({
    status: z.literal('needs_input'),
    questions: z.array(z.string().trim().min(1).max(200)).min(1).max(3),
  }),
  z.object({ status: z.literal('refused'), reason: z.string().trim().min(1).max(300) }),
]);

/** 1回の推論。利用量を合計に足し、中止・失敗は AiError（合計を添える） */
export async function call(
  opts: PipelineOptions,
  messages: ChatMessage[],
  schemaName: string,
  totals: Totals,
): Promise<string> {
  if (opts.signal?.aborted)
    throw new AiError('ai_cancelled', '生成を中止しました', false, undefined, totals);
  try {
    const r = await opts.provider.complete({
      messages,
      schemaName,
      maxTokens: opts.maxTokens,
      temperature: opts.temperature,
      signal: opts.signal,
    });
    totals.calls += 1;
    totals.inputTokens += r.usage.inputTokens;
    totals.outputTokens += r.usage.outputTokens;
    totals.latencyMs += r.latencyMs;
    if (r.finishReason === 'length')
      return `${r.text}\n（注：出力が長すぎて途中で切れています。短くしてください）`;
    return r.text;
  } catch (err) {
    if (err instanceof AiError) {
      if (err.usage) {
        totals.calls += err.usage.calls;
        totals.inputTokens += err.usage.inputTokens;
        totals.outputTokens += err.usage.outputTokens;
        totals.latencyMs += err.usage.latencyMs;
      }
      err.usage = totals;
      throw err;
    }
    throw new AiError('ai_unavailable', (err as Error).message, true, undefined, totals);
  }
}

export const issuesOf = (e: z.ZodError) =>
  e.issues.slice(0, 10).map((i) => `${i.path.join('.') || '(全体)'}: ${i.message}`);

/**
 * 文字列の中の裏付けのない価格・実績を含む文を除く。必須の短い項目が空になる場合は除かない（再依頼する）。
 * 返り値: 除いた主張、除けなかった主張
 */
export function stripClaims(value: unknown, facts: FactInput[], existing?: Set<string>) {
  const removed: ClaimViolation[] = [];
  const remaining: ClaimViolation[] = [];
  const walk = (v: unknown, path: string): unknown => {
    if (typeof v === 'string') {
      // 利用者が既に書いていた文章（編集で写しただけのもの）は対象外
      if (existing?.has(v)) return v;
      // An address is no text of the page (flattenTexts), and half an address leads nowhere
      if (/(^|\.)href$/.test(path)) return v;
      const found = findUnsupportedClaims([{ path, text: v }], facts);
      if (found.length === 0) return v;
      const sentences = v.split(/(?<=[。！？!?\n])/);
      const kept = sentences.filter(
        (s) => findUnsupportedClaims([{ path, text: s }], facts).length === 0,
      );
      const next = kept.join('').trim();
      if (next.length === 0) {
        remaining.push(...found);
        return v;
      }
      removed.push(...found);
      return next;
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}[${i}]`));
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [k, walk(x, path ? `${path}.${k}` : k)]),
      );
    return v;
  };
  const out = walk(value, '');
  return { value: out, removed, remaining };
}

export const emptyTotals = (): Totals => ({
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  latencyMs: 0,
});

/** 初稿：設計案を作り、現在の下書きを置き換える編集操作にする */
export async function runDraft(
  opts: PipelineOptions & {
    brief: string;
    currentSiteName: string;
    contentLocale?: 'ja' | 'en' | 'ko';
    responseLocale?: 'ja' | 'en' | 'ko';
  },
): Promise<Outcome> {
  const totals = emptyTotals();
  const messages = draftMessages({
    brief: opts.brief,
    facts: opts.facts,
    currentSiteName: opts.currentSiteName,
    contentLocale: opts.contentLocale,
    responseLocale: opts.responseLocale,
  });
  const maxRepairs = opts.maxRepairs ?? 1;
  let problems: string[] = [];
  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    const text = await call(opts, messages, 'site_plan', totals);
    messages.push({ role: 'assistant', content: text });
    const result = interpretDraft(text, opts);
    if ('problems' in result) {
      problems = result.problems;
      messages.push(repairMessage(problems));
      continue;
    }
    return { ...result, totals } as Outcome;
  }
  throw invalid(problems, totals);
}

export function invalid(problems: string[], totals: Totals) {
  const claims = problems.some((p) => p.startsWith('裏付けのない'));
  return new AiError(
    claims ? 'ai_unverified_claims' : 'ai_invalid_output',
    claims
      ? '確認されていない価格・実績を含む文章しか作れなかったため、変更を保存しませんでした'
      : 'AIの出力が設計データの形式に合わなかったため、変更を保存しませんでした',
    false,
    { problems },
    totals,
  );
}

function interpretDraft(
  text: string,
  opts: PipelineOptions & { responseLocale?: ResponseLocale },
): Interpreted {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch {
    return { problems: ['JSON として読めません'] };
  }
  return interpretSitePlan(raw, opts);
}

/**
 * 設計案（SitePlan の形の値）を検証し、裏付けのない主張を除き、編集操作にして下書きに当てる（P0・P1 で共有）。
 * 問題があれば problems（再依頼に使う）
 */
export function interpretSitePlan(
  raw: unknown,
  opts: PipelineOptions & { responseLocale?: ResponseLocale },
): Interpreted {
  const stripped = stripClaims(raw, opts.facts);
  const parsed = SitePlan.safeParse(stripped.value);
  if (!parsed.success) return { problems: issuesOf(parsed.error) };
  const plan = parsed.data;
  if (plan.status === 'needs_input') return { status: 'needs_input', questions: plan.questions };
  if (stripped.remaining.length)
    return {
      problems: stripped.remaining.map(
        (v) =>
          `裏付けのない${v.kind === 'price' ? '価格' : '実績'}「${v.claim}」（${v.path}）を除いてください`,
      ),
    };
  let compiled;
  try {
    compiled = compilePlan(plan, opts.doc);
  } catch (err) {
    if (err instanceof PlanError) return { problems: [err.message, ...err.issues] };
    throw err;
  }
  let applied;
  try {
    applied = applyOps(opts.doc, compiled.ops);
  } catch (err) {
    if (err instanceof EditError) return { problems: editProblems(err) };
    throw err;
  }
  const leftover = findUnsupportedClaims(changedTexts(opts.doc, applied.document), opts.facts);
  if (leftover.length)
    return {
      problems: leftover.map((v) => `裏付けのない表現「${v.claim}」（${v.path}）を除いてください`),
    };
  const loc = asResponseLocale(opts.responseLocale);
  const notes = [...compiled.notes, ...claimNotes(stripped.removed, loc)];
  return {
    status: 'applied',
    ops: compiled.ops,
    document: applied.document,
    changes: diffDocuments(opts.doc, applied.document),
    targets: applied.targets,
    summary: AI_TEXT.draftSummary[loc](plan.pages.length),
    notes,
  };
}

function editProblems(err: EditError): string[] {
  const details = Array.isArray(err.details)
    ? (err.details as { path?: unknown; message?: string }[])
        .slice(0, 8)
        .map(
          (d) => `${Array.isArray(d.path) ? d.path.join('.') : (d.path ?? '')}: ${d.message ?? ''}`,
        )
    : [];
  return [err.message, ...details];
}

function claimNotes(removed: ClaimViolation[], loc: ResponseLocale): string[] {
  if (removed.length === 0) return [];
  const claims = [...new Set(removed.map((v) => v.claim))].slice(0, 5);
  return [AI_TEXT.claimsRemoved[loc](claims.join(AI_TEXT.listSeparator[loc]))];
}

/** "new:<名前>" の仮IDと、省略された要素IDを振る */
export function assignIds(raw: { ops: unknown[]; targets: string[] }) {
  const map = new Map<string, string>();
  const kindOf = (o: Record<string, unknown>, parentKey: string): IdKind => {
    if ('sections' in o || parentKey === 'page') return 'page';
    if ('preset' in o || parentKey === 'scene') return 'scene';
    if ('type' in o && 'props' in o) return 'section';
    if (parentKey === 'fields') return 'field';
    if (parentKey === 'items' && 'pageId' in o && 'label' in o && !('title' in o)) return 'nav';
    return 'item';
  };
  // 1回目：定義（id を持つ／持つべきオブジェクト）に ID を振る
  const define = (v: unknown, parentKey: string) => {
    if (Array.isArray(v)) {
      for (const x of v) define(x, parentKey);
      return;
    }
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    const needsId =
      ['page', 'section', 'scene'].includes(parentKey) ||
      ['sections', 'items', 'rows', 'images', 'fields', 'steps', 'hotspots'].includes(parentKey);
    if (needsId) {
      if (typeof o.id === 'string' && /^new:[a-z0-9_]{1,40}$/.test(o.id)) {
        if (!map.has(o.id)) map.set(o.id, newId(kindOf(o, parentKey)));
        o.id = map.get(o.id);
      } else if (o.id === undefined) {
        o.id = newId(kindOf(o, parentKey));
      }
    }
    for (const [k, x] of Object.entries(o)) define(x, k);
  };
  for (const op of raw.ops) define(op, '');
  // 2回目：参照（pageId・sectionId・targets 等）の仮IDを置き換える
  const replace = (s: string) => s.replace(/new:[a-z0-9_]{1,40}/g, (m) => map.get(m) ?? m);
  const refs = (v: unknown): unknown => {
    if (typeof v === 'string') return replace(v);
    if (Array.isArray(v)) return v.map(refs);
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, refs(x)]));
    return v;
  };
  return { ops: refs(raw.ops) as unknown[], targets: raw.targets.map(replace) };
}

export interface EditOptions {
  instruction: string;
  scope: string[] | null;
  /** 部品の中で変えてよい項目（部品単位の依頼。null は部品の中すべて） */
  allowedPaths?: string[] | null;
  /** 説明・確認の質問を書く言語（依頼した人の管理画面の言語） */
  responseLocale?: 'ja' | 'en' | 'ko';
  /** サイトの文章を書く言語（編集中の言語） */
  contentLocale?: 'ja' | 'en' | 'ko';
}

/** 部分修正：依頼に関係する要素だけを型付きの編集操作で変える */
export async function runEdit(opts: PipelineOptions & EditOptions): Promise<Outcome> {
  const totals = emptyTotals();
  const messages = editMessages({
    instruction: opts.instruction,
    scope: opts.scope,
    allowedPaths: opts.allowedPaths ?? null,
    responseLocale: opts.responseLocale ?? 'ja',
    contentLocale: opts.contentLocale ?? defaultLang(opts.doc),
    doc: opts.doc,
    facts: opts.facts,
  });
  const maxRepairs = opts.maxRepairs ?? 1;
  let problems: string[] = [];
  let lastScopeIssue: string[] | null = null;
  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    const text = await call(opts, messages, 'site_edit', totals);
    messages.push({ role: 'assistant', content: text });
    const r = interpretEdit(text, opts);
    if ('problems' in r) {
      problems = r.problems;
      lastScopeIssue = r.scope ?? null;
      messages.push(repairMessage(problems));
      continue;
    }
    return { ...r, totals } as Outcome;
  }
  if (lastScopeIssue)
    throw new AiError(
      'ai_out_of_scope',
      '依頼の対象外の箇所まで変更しようとしたため、変更を保存しませんでした',
      false,
      { problems, outOfScope: lastScopeIssue },
      totals,
    );
  throw invalid(problems, totals);
}

function interpretEdit(
  text: string,
  opts: PipelineOptions & EditOptions,
): Interpreted<{ scope?: string[] }> {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch {
    return { problems: ['JSON として読めません'] };
  }
  return interpretEditOutput(raw, opts);
}

/**
 * 部分修正の出力（EditOutput の形の値）を検証して下書きに当てる（P0・P1 で共有）。範囲・部品の項目・拡張の
 * ブロック・人が決める操作・裏付けのない主張を確かめる。extraCheck は P1 の許可した操作の集合の検査
 */
export function interpretEditOutput(
  raw: unknown,
  opts: PipelineOptions & EditOptions,
  extraCheck?: (ops: EditOp[]) => string[],
): Interpreted<{ scope?: string[] }> {
  const parsed = EditOutput.safeParse(raw);
  if (!parsed.success) return { problems: issuesOf(parsed.error) };
  const out = parsed.data;
  if (out.status === 'needs_input') return { status: 'needs_input', questions: out.questions };
  if (out.status === 'refused') return { status: 'refused', reason: out.reason };
  const loc = asResponseLocale(opts.responseLocale);

  const withIds = assignIds({ ops: out.ops, targets: out.targets });
  const badRefs = withIds.targets.filter((t) => !SCOPE_REF.test(t));
  if (badRefs.length) return { problems: badRefs.map((t) => `targets の書き方が不正です: ${t}`) };
  const stripped = stripClaims(withIds.ops, opts.facts, new Set(flattenTexts(opts.doc).values()));
  if (stripped.remaining.length)
    return {
      problems: stripped.remaining.map(
        (v) => `裏付けのない${v.kind === 'price' ? '価格' : '実績'}「${v.claim}」を除いてください`,
      ),
    };
  const opsParsed = z.array(EditOp).safeParse(stripped.value);
  if (!opsParsed.success) return { problems: issuesOf(opsParsed.error) };
  const ops = opsParsed.data;
  const reserved = reservedForPeople(ops);
  if (reserved.length) return { problems: reserved };
  const extra = extraCheck?.(ops) ?? [];
  if (extra.length) return { problems: extra, scope: withIds.targets };
  if (!withinUserScope(withIds.targets, opts.scope, opts.doc))
    return {
      problems: [`編集対象（${opts.scope?.join(', ')}）の外を targets に含めないでください`],
      scope: withIds.targets,
    };
  let applied;
  try {
    applied = applyOps(opts.doc, ops);
  } catch (err) {
    if (err instanceof EditError) return { problems: editProblems(err) };
    throw err;
  }
  const extProblems = extensionBlockProblems(opts.doc, applied.document);
  if (extProblems.length) return { problems: extProblems };
  const outside = outOfScope(applied.targets, withIds.targets, ops, opts.doc, applied.document);
  if (outside.length)
    return {
      problems: [`targets に挙げていない箇所を変更しています: ${outside.slice(0, 8).join(', ')}`],
      scope: outside,
    };
  if (opts.scope?.length && !opts.scope.includes('site')) {
    const outsideUser = outOfScope(applied.targets, opts.scope, ops, opts.doc, applied.document);
    if (outsideUser.length)
      return {
        problems: [`編集対象の外を変更しています: ${outsideUser.slice(0, 8).join(', ')}`],
        scope: outsideUser,
      };
  }
  // 部品単位の依頼：選んだ部品の、許可した項目だけが変わったかを文書全体で確かめる
  if (opts.scope?.length && opts.allowedPaths?.length) {
    const outside = partEditViolations(opts.doc, applied.document, opts.scope, opts.allowedPaths);
    if (outside.length)
      return {
        problems: [
          `変更してよい項目（${opts.allowedPaths.join(', ')}）の外を変更しています: ${outside.slice(0, 6).join(', ')}`,
        ],
        scope: outside,
      };
  }
  const leftover = findUnsupportedClaims(changedTexts(opts.doc, applied.document), opts.facts);
  if (leftover.length)
    return { problems: leftover.map((v) => `裏付けのない表現「${v.claim}」を除いてください`) };
  const changes = diffDocuments(opts.doc, applied.document);
  return {
    status: 'applied',
    ops,
    document: applied.document,
    changes,
    targets: applied.targets,
    summary:
      out.summary ||
      localizedChanges(changes.slice(0, 3), loc)
        .map((c) => c.label)
        .join(AI_TEXT.listSeparator[loc]) ||
      AI_TEXT.noChangeSummary[loc],
    notes: claimNotes(stripped.removed, loc),
  };
}

/**
 * AI の編集の出力に含めてはいけない操作（人が決めること）。モデルの出力は信頼しない入力として扱い、範囲（targets）の宣言に
 * 「site」とあっても通さない：
 * - 訳（set_translations）：訳は翻訳の依頼か翻訳版の編集でサーバーが作る。モデルが「確認済み」の訳を書けば人の確認を飛ばせてしまう
 * - 用語集（set_glossary）：訳の決まりは人が決める
 * - 言語の追加・公開の対象（meta.languages）：どの言語を公開するかは人が決める
 */
export function reservedForPeople(ops: EditOp[]): string[] {
  const out: string[] = [];
  for (const op of ops) {
    if (op.op === 'set_translations')
      out.push('訳（set_translations）は出力しないでください。訳は翻訳の依頼で作ります');
    else if (op.op === 'set_glossary')
      out.push('用語集（set_glossary）は変更しないでください。担当者が決めます');
    else if (
      op.op === 'update_meta' &&
      ('languages' in (op.changes as Record<string, unknown>) ||
        (op.unset ?? []).some((p) => p === 'languages' || p.startsWith('languages.')))
    )
      out.push(
        'サイトの言語・公開の対象（meta.languages）は変更しないでください。担当者が決めます',
      );
  }
  return [...new Set(out)];
}

/**
 * 拡張のブロックは、導入した拡張と設定を人が選んで置く（M07）。AI は追加せず、拡張・ブロック・設定を変えない
 * （代わりの表示の文の修正と、依頼された削除・移動は許す）。
 */
export function extensionBlockProblems(before: SiteDocument, after: SiteDocument): string[] {
  const blocks = (d: SiteDocument) =>
    new Map(
      d.pages
        .flatMap((p) => p.sections)
        .flatMap((s) => (s.type === 'extension_block' ? [[s.id, s.props] as const] : [])),
    );
  const was = blocks(before);
  const problems: string[] = [];
  for (const [id, p] of blocks(after)) {
    const old = was.get(id);
    if (!old) {
      problems.push(
        `拡張のブロック（${id}）は追加できません。拡張のブロックはスタジオの「拡張のブロックを追加」から置きます`,
      );
    } else if (
      old.extensionId !== p.extensionId ||
      old.blockId !== p.blockId ||
      JSON.stringify(old.settings ?? {}) !== JSON.stringify(p.settings ?? {})
    ) {
      problems.push(
        `拡張のブロック（${id}）の拡張・ブロック・設定は変えられません。fallback の文だけ変えられます`,
      );
    }
  }
  return problems;
}

const TranslateOutput = z.object({
  status: z.literal('ok'),
  translations: z.record(z.string(), z.union([z.string().max(5000), z.array(z.string().max(200))])),
});

/** 1回の翻訳の依頼で送る項目の数（長いサイトは分けて送る） */
const TRANSLATE_BATCH = 60;

/**
 * 翻訳：訳のない項目（keys を指定したときはその項目）を、指定の言語の下書き（未確認）の訳にする。
 * 数・型番の欠落と追加、用語の扱い（原文のまま・決めた訳）を検査し、合わない訳は1回だけ直させ、直らなければ除く。
 * 承認済みの訳は、keys で指定されない限り上書きしない（原文が変わった訳も「更新の候補」として残す）。
 */
export async function runTranslate(
  opts: PipelineOptions & {
    lang: SiteLang;
    keys?: string[] | null;
    responseLocale?: ResponseLocale;
  },
): Promise<Outcome> {
  const totals = emptyTotals();
  const states = translationStates(opts.doc, opts.lang).filter((st) =>
    opts.keys?.length ? opts.keys.includes(st.key) : st.state === 'missing',
  );
  const entries: Record<string, TranslationEntry> = {};
  const dropped: string[] = [];
  for (let i = 0; i < states.length; i += TRANSLATE_BATCH) {
    const batch = states.slice(i, i + TRANSLATE_BATCH);
    const messages = translateMessages({
      lang: opts.lang,
      sourceLang: defaultLang(opts.doc),
      fields: batch.map((b) => ({ key: b.key, value: b.source, kind: b.kind })),
      glossary: (opts.doc.glossary ?? []).map((g) => ({
        term: g.term,
        mode: g.mode,
        translation: g.translations?.[opts.lang],
      })),
      facts: opts.facts,
    });
    let pending = new Map(batch.map((b) => [b.key, b]));
    for (let attempt = 0; attempt <= (opts.maxRepairs ?? 1) && pending.size; attempt++) {
      const text = await call(opts, messages, 'site_translate', totals);
      messages.push({ role: 'assistant', content: text });
      let out: z.infer<typeof TranslateOutput> | null = null;
      try {
        const parsed = TranslateOutput.safeParse(extractJson(text));
        out = parsed.success ? parsed.data : null;
      } catch {
        out = null;
      }
      if (!out) {
        messages.push(
          repairMessage(['JSON の形式（{"status":"ok","translations":{…}}）で返してください']),
        );
        continue;
      }
      const problems: string[] = [];
      for (const [key, v] of Object.entries(out.translations)) {
        const st = pending.get(key);
        if (!st) continue;
        if (Array.isArray(st.source) !== Array.isArray(v)) {
          problems.push(
            `${key}: 原文と同じ形（${Array.isArray(st.source) ? '配列' : '文字列'}）で返してください`,
          );
          continue;
        }
        if (Array.isArray(v) && Array.isArray(st.source) && v.length !== st.source.length) {
          problems.push(`${key}: 選択肢の数を原文（${st.source.length}件）と同じにしてください`);
          continue;
        }
        const issues = checkTranslation(opts.doc, opts.lang, key, v);
        if (issues.length) {
          problems.push(
            `${key}: ${issues
              .map((x) =>
                x.kind === 'figure_missing'
                  ? `原文の「${x.detail}」を残してください`
                  : x.kind === 'figure_added'
                    ? `原文にない「${x.detail}」を書かないでください`
                    : `用語「${x.detail}」の扱いに従ってください`,
              )
              .join('、')}`,
          );
          continue;
        }
        entries[key] = { v, s: 'draft', h: sourceHash(st.source) };
        pending.delete(key);
      }
      if (problems.length) messages.push(repairMessage(problems));
      else break;
    }
    dropped.push(...pending.keys());
    pending = new Map();
  }
  const ops: EditOp[] = Object.keys(entries).length
    ? [{ op: 'set_translations', lang: opts.lang, entries }]
    : [];
  const applied = ops.length ? applyOps(opts.doc, ops) : { document: opts.doc, targets: [] };
  const loc = asResponseLocale(opts.responseLocale);
  const notes = dropped.length ? [AI_TEXT.translationDropped[loc](dropped.length)] : [];
  if (!ops.length && states.length)
    throw new AiError(
      'ai_invalid_output',
      '訳を作れませんでした（形式・数・用語の検査に合格しませんでした）',
      false,
      { dropped },
      totals,
    );
  return {
    status: 'applied',
    ops,
    document: applied.document,
    changes: diffDocuments(opts.doc, applied.document),
    targets: applied.targets,
    summary: AI_TEXT.translationSummary[loc](opts.lang, Object.keys(entries).length),
    notes,
    totals,
  };
}
