import {
  AiError,
  costMicroYen,
  type CompletionRequest,
  type CompletionResult,
  type InferenceProvider,
} from './provider';

/** 推論の単価（100万トークンあたりの円） */
export interface Pricing {
  inputYenPerMTok: number;
  outputYenPerMTok: number;
}

/** 会話の書式（役割の印など）に足すトークン数：1メッセージあたりと全体 */
const PER_MESSAGE_TOKENS = 16;
const PER_REQUEST_TOKENS = 64;

/**
 * 推論1回の原価の上限（マイクロ円）。入力のトークン数は、送る文章の UTF-8 のバイト数に会話の書式の分を足した数を
 * 超えない（バイト単位の BPE では、各トークンは1バイト以上を表す）。出力は依頼の maxTokens を超えない。
 * 実際の原価はこれ以下になる（D-13、再監査の指摘 3）。
 */
export function worstCaseCallMicroYen(req: CompletionRequest, price: Pricing): number {
  const inputTokens = req.messages.reduce(
    (n, m) => n + Buffer.byteLength(m.content, 'utf8') + PER_MESSAGE_TOKENS,
    PER_REQUEST_TOKENS,
  );
  return costMicroYen({ inputTokens, outputTokens: req.maxTokens }, price);
}

/**
 * 1回の AI の依頼（再試行を含む）が使える上限を守る推論。推論の前に、これまでの原価（前の試行の分を含む）と
 * この推論の最悪の原価の合計が上限を超えるなら、推論をせずに止める（ai_run_budget、再試行しない）。
 * 無料の枠の依頼で、受付の時に確保した額を超えて使わないために使う。
 */
export class BudgetedProvider implements InferenceProvider {
  /** この試行で使った原価（マイクロ円） */
  private spent = 0;

  constructor(
    private readonly inner: InferenceProvider,
    private readonly opts: {
      /** 上限（マイクロ円） */
      limitMicroYen: number;
      /** 前の試行までに記録された原価（マイクロ円） */
      spentBeforeMicroYen: number;
      price: Pricing;
      /** 上限に達したときの説明（利用者に示す） */
      message: string;
    },
  ) {}

  get driver() {
    return this.inner.driver;
  }
  get model() {
    return this.inner.model;
  }
  get revision() {
    return this.inner.revision;
  }
  get simulated() {
    return this.inner.simulated;
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const worst = worstCaseCallMicroYen(req, this.opts.price);
    const spent = this.opts.spentBeforeMicroYen + this.spent;
    if (spent + worst > this.opts.limitMicroYen)
      throw new AiError('ai_run_budget', this.opts.message, false, {
        limitYen: this.opts.limitMicroYen / 1_000_000,
        spentYen: spent / 1_000_000,
        nextCallMaxYen: worst / 1_000_000,
      });
    try {
      const r = await this.inner.complete(req);
      this.spent += costMicroYen(r.usage, this.opts.price);
      return r;
    } catch (err) {
      if (err instanceof AiError && err.usage)
        this.spent += costMicroYen(err.usage, this.opts.price);
      throw err;
    }
  }
}
