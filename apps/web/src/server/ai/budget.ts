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

/** 推論1回の精算の結果 */
export type Settlement =
  /** 推論サービスの確かな利用量による原価 */
  | {
      kind: 'confirmed';
      costMicroYen: number;
      inputTokens: number;
      outputTokens: number;
      providerRequestId?: string;
    }
  /** 要求が届いていない（原価なし） */
  | { kind: 'not_dispatched' }
  /** 届いた可能性があり、利用量を確かめられない（押さえた額のまま残す。推論サービスの記録との照合で精算する） */
  | { kind: 'unconfirmed'; providerRequestId?: string };

/** 推論サービスの要求の ID があれば精算の結果に添える（照合に使う） */
const withRequestId = <T extends Settlement>(s: T, id: string | null | undefined): T =>
  id && s.kind !== 'not_dispatched' ? { ...s, providerRequestId: id } : s;

/**
 * 推論1回ごとの原価の記録（D-13、再監査の指摘 4）。hold は推論の前に最悪の原価を押さえる（上限を超えるなら
 * ai_run_budget で断る。これまでの推論の確かな原価と、確かめられない・未精算の推論の押さえた額を数える）。
 * price は押さえに使った単価で、記録に残す（後から届いた利用量をこの単価で精算する。P1-A-002）。
 * settle は推論の後の精算。
 */
export interface CallLedger {
  hold(worstMicroYen: number, price: Pricing): Promise<string>;
  settle(id: string, outcome: Settlement): Promise<void>;
}

/** 推論の失敗から精算の結果を決める（届いていないと分かるものだけ原価なし。分からなければ押さえたまま） */
export function settlementOfError(err: unknown, price: Pricing): Settlement {
  if (err instanceof AiError) {
    if (err.dispatched === false) return { kind: 'not_dispatched' };
    if (err.usageConfirmed && err.usage)
      return withRequestId(
        {
          kind: 'confirmed',
          costMicroYen: costMicroYen(err.usage, price),
          inputTokens: err.usage.inputTokens,
          outputTokens: err.usage.outputTokens,
        },
        err.providerRequestId,
      );
    return withRequestId({ kind: 'unconfirmed' }, err.providerRequestId);
  }
  return { kind: 'unconfirmed' };
}

/**
 * 原価を記録しながら推論する。推論の前に最悪の原価を押さえ（CallLedger.hold。上限を超えるなら推論しない）、
 * 推論の後に、確かな利用量なら実際の原価で精算し、利用量が報告されない・不正・時間切れなどで確かめられなければ
 * 押さえた額のまま残す。精算の記録に失敗しても押さえた額が残る（少なく数えない）。
 */
export class MeteredProvider implements InferenceProvider {
  constructor(
    private readonly inner: InferenceProvider,
    private readonly ledger: CallLedger,
    private readonly price: Pricing,
    private readonly onSettleError: (err: unknown) => void = () => undefined,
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
    const id = await this.ledger.hold(worstCaseCallMicroYen(req, this.price), this.price);
    let r: CompletionResult;
    try {
      // 記録の ID を要求の ID として送る（推論サービスの利用の記録との照合。P1-D13-5）
      r = await this.inner.complete({ ...req, clientRequestId: id });
    } catch (err) {
      await this.settle(id, settlementOfError(err, this.price));
      throw err;
    }
    await this.settle(
      id,
      withRequestId(
        r.usageConfirmed
          ? {
              kind: 'confirmed',
              costMicroYen: costMicroYen(r.usage, this.price),
              inputTokens: r.usage.inputTokens,
              outputTokens: r.usage.outputTokens,
            }
          : { kind: 'unconfirmed' },
        r.providerRequestId,
      ),
    );
    return r;
  }

  private async settle(id: string, outcome: Settlement) {
    try {
      await this.ledger.settle(id, outcome);
    } catch (err) {
      // 押さえた額（pending）のまま残る。少なく数えることはない
      this.onSettleError(err);
    }
  }
}
