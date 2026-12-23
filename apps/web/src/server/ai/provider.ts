import { hasForbiddenKey } from '@mirai/site-schema';
import { AI_REQUEST_EXTRA_KEYS } from '../config';
/**
 * 推論の入れ替え可能な境界。アプリは「メッセージを渡して JSON 文字列を受け取る」ことだけに依存する。
 * 実推論は OpenAI 互換の chat/completions API（vLLM・TGI・推論サービス）、試験は模擬（simulated.ts）。
 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  messages: ChatMessage[];
  /** json_schema 形式の応答指定に使う（対応しない配信では無視される） */
  schemaName: string;
  jsonSchema?: Record<string, unknown>;
  maxTokens: number;
  temperature: number;
  signal?: AbortSignal;
  /**
   * 推論1回の記録の ID（ai_run_calls.id）。推論サービスに要求の ID として送り（AI_CLIENT_REQUEST_ID_HEADER）、
   * 後から推論サービスの利用の記録と照合する（P1-D13-5）
   */
  clientRequestId?: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface CompletionResult {
  text: string;
  usage: Usage;
  /**
   * 利用量が推論サービスの報告で確かめられたか（D-13、再監査の指摘 4）。報告がない・数が不正なら false で、
   * usage は確かな値ではない（原価は見込みの上限で数える）。明示の 0 は確かな 0（true）
   */
  usageConfirmed: boolean;
  latencyMs: number;
  finishReason: string | null;
  /** 推論サービスが付けた要求の ID（応答の x-request-id、なければ本文の id）。照合に使う */
  providerRequestId?: string | null;
}

export interface InferenceProvider {
  /** 記録用の識別子（openai_compatible / simulated） */
  readonly driver: string;
  readonly model: string;
  readonly revision: string | null;
  /** true の結果は模擬。実推論の実績・評価として扱わない */
  readonly simulated: boolean;
  complete(req: CompletionRequest): Promise<CompletionResult>;
}

export type AiErrorCode =
  | 'ai_timeout'
  | 'ai_unavailable'
  | 'ai_rate_limited'
  | 'ai_rejected'
  | 'ai_invalid_output'
  | 'ai_unverified_claims'
  | 'ai_out_of_scope'
  | 'ai_cancelled'
  | 'ai_budget_exceeded'
  | 'ai_run_budget'
  | 'ai_conflict'
  | 'ai_internal';

/** 推論・生成の失敗。retryable は時間をおいた再実行で回復し得るか */
export class AiError extends Error {
  /**
   * 推論サービスに要求が届いた可能性があるか（原価が発生し得るか）。false は送る前の失敗だと分かるもの
   * （接続できない・名前解決できない・送る前の中止）だけ。HTTP の応答が返った誤り（408・429・4xx・5xx）は
   * 届いている（状態コードだけでは原価が発生していないとは言えない。再監査の指摘 5）。未設定は「分からない」
   * として扱う（控えめに数える）
   */
  readonly dispatched: boolean | undefined;
  /** usage が推論サービスの報告で確かめられた値か */
  readonly usageConfirmed: boolean;
  /** 推論サービスが付けた要求の ID（誤りの応答の x-request-id。照合に使う） */
  readonly providerRequestId: string | null;

  constructor(
    public readonly code: AiErrorCode,
    message: string,
    public readonly retryable = false,
    public readonly details?: unknown,
    /** 失敗までに発生した利用量（原価の記録に使う） */
    public usage?: Usage & { calls: number; latencyMs: number },
    meta: {
      dispatched?: boolean;
      usageConfirmed?: boolean;
      providerRequestId?: string | null;
    } = {},
  ) {
    super(message);
    this.name = 'AiError';
    this.dispatched = meta.dispatched;
    this.usageConfirmed = meta.usageConfirmed ?? false;
    this.providerRequestId = meta.providerRequestId ?? null;
  }
}

/** トークン数として正しい値（0 以上の整数）か。正しくなければ null */
function tokenCount(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

/**
 * HTTP の誤りの応答の本文と、そこに付いた推論サービスの利用量の報告（0 以上の整数が両方そろうときだけ確かな値。
 * なければ null）
 */
async function errorReport(res: Response): Promise<{ body: string; usage: Usage | null }> {
  const body = await res.text().catch(() => '');
  let usage: Usage | null = null;
  try {
    const j = JSON.parse(body) as {
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    } | null;
    const input = tokenCount(j?.usage?.prompt_tokens);
    const output = tokenCount(j?.usage?.completion_tokens);
    if (input !== null && output !== null) usage = { inputTokens: input, outputTokens: output };
  } catch {
    // JSON でない本文には利用量の報告がない
  }
  return { body: body.slice(0, 300), usage };
}

/** 接続の前に失敗した（要求が送られていない）ことが分かる誤り */
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);
/** 接続の誤りが、要求を送る前の失敗だと分かるか（複数の宛先を試した場合は、すべてが送る前の失敗のとき） */
function notSent(err: unknown): boolean {
  const e = err as {
    code?: unknown;
    cause?: { code?: unknown; errors?: { code?: unknown }[] };
  } | null;
  const nested = e?.cause?.errors;
  if (Array.isArray(nested) && nested.length > 0)
    return nested.every((x) => typeof x?.code === 'string' && NOT_SENT.has(x.code));
  const c = e?.cause?.code ?? e?.code;
  return typeof c === 'string' && NOT_SENT.has(c);
}

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey?: string;
  model: string;
  revision?: string | null;
  responseFormat: 'json_schema' | 'json_object' | 'none';
  timeoutMs: number;
  /** 推論1回の記録の ID を送る要求の見出しの名前（空なら送らない）。照合に使う（P1-D13-5） */
  clientRequestIdHeader?: string | null;
  /**
   * 要求に足す項目（AI_REQUEST_EXTRA。思考の制御など）。名前は AI_REQUEST_EXTRA_KEYS だけを送り、それ以外
   * （max_tokens・stream・response_format など）は捨てる（原価の見込みと検証を崩さない）
   */
  extraBody?: Record<string, unknown>;
  fetchImpl?: typeof fetch;
}

/** 推論サービスの要求の ID（英数字と - _ . : だけ、200 文字まで。それ以外は記録しない） */
function requestIdOf(v: unknown): string | null {
  return typeof v === 'string' && /^[A-Za-z0-9._:-]{1,200}$/.test(v) ? v : null;
}

/** OpenAI 互換の chat/completions を呼ぶ。HTTP の失敗を再試行の可否つきの AiError に変換する */
export class OpenAiCompatibleProvider implements InferenceProvider {
  readonly driver = 'openai_compatible';
  readonly simulated = false;
  readonly model: string;
  readonly revision: string | null;

  constructor(private readonly opts: OpenAiCompatibleOptions) {
    this.model = opts.model;
    this.revision = opts.revision ?? null;
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const started = Date.now();
    // 送る前に中止されていれば、要求は届いていない
    if (req.signal?.aborted)
      throw new AiError('ai_cancelled', '生成を中止しました', false, undefined, undefined, {
        dispatched: false,
      });
    const timeout = AbortSignal.timeout(this.opts.timeoutMs);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
    // 足す項目は認めた名前だけ（設定の検査と二重の守り）。送る値（model など）はこちらが優先する
    const extra = Object.entries(this.opts.extraBody ?? {}).filter(([k]) =>
      (AI_REQUEST_EXTRA_KEYS as readonly string[]).includes(k),
    );
    const body: Record<string, unknown> = {
      ...Object.fromEntries(extra),
      model: this.opts.model,
      messages: req.messages,
      max_tokens: req.maxTokens,
      temperature: req.temperature,
    };
    if (this.opts.responseFormat === 'json_object') body.response_format = { type: 'json_object' };
    if (this.opts.responseFormat === 'json_schema' && req.jsonSchema)
      body.response_format = {
        type: 'json_schema',
        json_schema: { name: req.schemaName, schema: req.jsonSchema },
      };

    let res: Response;
    try {
      res = await (this.opts.fetchImpl ?? fetch)(
        `${this.opts.baseUrl.replace(/\/$/, '')}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
            ...(this.opts.clientRequestIdHeader && req.clientRequestId
              ? { [this.opts.clientRequestIdHeader]: req.clientRequestId }
              : {}),
          },
          body: JSON.stringify(body),
          signal,
        },
      );
    } catch (err) {
      // 送った後の中止・時間切れは、推論サービスが処理した（原価が発生した）可能性がある。利用量は分からない
      if (req.signal?.aborted)
        throw new AiError('ai_cancelled', '生成を中止しました', false, undefined, undefined, {
          dispatched: true,
        });
      if (timeout.aborted)
        throw new AiError(
          'ai_timeout',
          'AIの応答が時間内に返りませんでした',
          true,
          undefined,
          undefined,
          { dispatched: true },
        );
      throw new AiError(
        'ai_unavailable',
        `AIサービスに接続できませんでした（${(err as Error).message}）`,
        true,
        undefined,
        undefined,
        // 接続の前の失敗だけを「届いていない」とする。接続の途中で切れたものは分からない
        { dispatched: !notSent(err) },
      );
    }
    const latencyMs = Date.now() - started;
    const headerRequestId = requestIdOf(res.headers.get('x-request-id'));
    if (!res.ok) {
      // HTTP の誤りの応答が返った要求は推論サービスに届いている。状態コード（408・429・4xx・5xx）だけでは
      // 原価が発生していないとは言えないため、確かな利用量の報告があればその原価、なければ押さえたまま数える
      // （推論サービスごとの「原価なし」の保証は P1 で確かめる。再監査の指摘 5）。再試行の可否は精算と別に
      // 状態コードで決める（従来どおり：429・5xx は再試行、ほかの 4xx は再試行しない）
      const { body: text, usage } = await errorReport(res);
      const used = usage ? { ...usage, calls: 1, latencyMs } : undefined;
      const meta = {
        dispatched: true,
        usageConfirmed: usage !== null,
        providerRequestId: headerRequestId,
      };
      if (res.status === 429)
        throw new AiError(
          'ai_rate_limited',
          'AIサービスの利用が混み合っています',
          true,
          undefined,
          used,
          meta,
        );
      if (res.status >= 500)
        throw new AiError(
          'ai_unavailable',
          `AIサービスが応答できませんでした（${res.status}）`,
          true,
          undefined,
          used,
          meta,
        );
      throw new AiError(
        'ai_rejected',
        `AIサービスが要求を受け付けませんでした（${res.status}）`,
        false,
        { status: res.status, body: text },
        used,
        meta,
      );
    }
    const json = (await res.json().catch(() => null)) as {
      id?: unknown;
      choices?: { message?: { content?: string | null }; finish_reason?: string | null }[];
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    } | null;
    const choice = json?.choices?.[0];
    const text = choice?.message?.content;
    // 利用量は推論サービスの報告どおりの、正しいトークン数のときだけ確かな値とする（欠け・不正を 0 にしない）
    const input = tokenCount(json?.usage?.prompt_tokens);
    const output = tokenCount(json?.usage?.completion_tokens);
    const usageConfirmed = input !== null && output !== null;
    const usage = { inputTokens: input ?? 0, outputTokens: output ?? 0 };
    const providerRequestId = headerRequestId ?? requestIdOf(json?.id);
    if (typeof text !== 'string') {
      throw new AiError(
        'ai_invalid_output',
        'AIの応答に本文がありませんでした',
        true,
        undefined,
        { ...usage, calls: 1, latencyMs },
        { dispatched: true, usageConfirmed, providerRequestId },
      );
    }
    return {
      text,
      usage,
      usageConfirmed,
      latencyMs,
      finishReason: choice?.finish_reason ?? null,
      providerRequestId,
    };
  }
}

/** 応答から JSON を取り出す（コードブロックや前置きが付いても最初の { から最後の } を読む） */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1]! : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new SyntaxError('JSON が見つかりません');
  const value: unknown = JSON.parse(body.slice(start, end + 1));
  // モデルの出力は信頼しない入力：プロトタイプの名前（__proto__ など）を含む出力は読まない（検証で黙って捨てられるため）
  if (hasForbiddenKey(value))
    throw new SyntaxError('__proto__・constructor・prototype という名前は使えません');
  return value;
}

/** 原価（マイクロ円）。単価は100万トークンあたりの円なので、トークン数×単価がそのままマイクロ円 */
export function costMicroYen(
  usage: Usage,
  price: { inputYenPerMTok: number; outputYenPerMTok: number },
): number {
  return Math.round(
    usage.inputTokens * price.inputYenPerMTok + usage.outputTokens * price.outputYenPerMTok,
  );
}
