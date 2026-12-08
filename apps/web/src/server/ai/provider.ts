import { hasForbiddenKey } from '@mirai/site-schema';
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
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface CompletionResult {
  text: string;
  usage: Usage;
  latencyMs: number;
  finishReason: string | null;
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
  constructor(
    public readonly code: AiErrorCode,
    message: string,
    public readonly retryable = false,
    public readonly details?: unknown,
    /** 失敗までに発生した利用量（原価の記録に使う） */
    public usage?: Usage & { calls: number; latencyMs: number },
  ) {
    super(message);
    this.name = 'AiError';
  }
}

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey?: string;
  model: string;
  revision?: string | null;
  responseFormat: 'json_schema' | 'json_object' | 'none';
  timeoutMs: number;
  fetchImpl?: typeof fetch;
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
    const timeout = AbortSignal.timeout(this.opts.timeoutMs);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
    const body: Record<string, unknown> = {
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
          },
          body: JSON.stringify(body),
          signal,
        },
      );
    } catch (err) {
      if (req.signal?.aborted) throw new AiError('ai_cancelled', '生成を中止しました');
      if (timeout.aborted)
        throw new AiError('ai_timeout', 'AIの応答が時間内に返りませんでした', true);
      throw new AiError(
        'ai_unavailable',
        `AIサービスに接続できませんでした（${(err as Error).message}）`,
        true,
      );
    }
    const latencyMs = Date.now() - started;
    if (res.status === 429)
      throw new AiError('ai_rate_limited', 'AIサービスの利用が混み合っています', true);
    if (res.status >= 500)
      throw new AiError(
        'ai_unavailable',
        `AIサービスが応答できませんでした（${res.status}）`,
        true,
      );
    if (!res.ok) {
      const text = (await res.text().catch(() => '')).slice(0, 300);
      throw new AiError(
        'ai_rejected',
        `AIサービスが要求を受け付けませんでした（${res.status}）`,
        false,
        {
          status: res.status,
          body: text,
        },
      );
    }
    const json = (await res.json().catch(() => null)) as {
      choices?: { message?: { content?: string | null }; finish_reason?: string | null }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    } | null;
    const choice = json?.choices?.[0];
    const text = choice?.message?.content;
    const usage = {
      inputTokens: json?.usage?.prompt_tokens ?? 0,
      outputTokens: json?.usage?.completion_tokens ?? 0,
    };
    if (typeof text !== 'string') {
      throw new AiError('ai_invalid_output', 'AIの応答に本文がありませんでした', true, undefined, {
        ...usage,
        calls: 1,
        latencyMs,
      });
    }
    return { text, usage, latencyMs, finishReason: choice?.finish_reason ?? null };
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
