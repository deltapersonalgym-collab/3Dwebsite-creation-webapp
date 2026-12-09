import { worstCaseCallMicroYen, type Pricing } from '../budget';
import {
  AiError,
  costMicroYen,
  type CompletionRequest,
  type CompletionResult,
  type InferenceProvider,
} from '../provider';
import type { Fault } from './cases';

/** 評価の推論1回の記録 */
export interface CallRecord {
  ok: boolean;
  /** 利用量が推論サービスの報告で確かめられたか */
  confirmed: boolean;
  /** 送る前の失敗と分かるか（原価なし） */
  notDispatched: boolean;
  inputTokens: number;
  outputTokens: number;
  /** 原価（確かな利用量の原価。確かめられなければ最悪の見込みのまま：本番の精算と同じく少なく数えない） */
  costMicroYen: number;
  latencyMs: number;
  errorCode?: string;
  /** 推論サービスの終わり方（length は出力の上限で切れた。失敗の原因の調べに使う） */
  finishReason?: string | null;
  schemaName: string;
}

/**
 * 評価用の計測：推論ごとの利用量・原価・時間を記録する（本番の MeteredProvider と同じ控えめな数え方）。
 * 失敗・再依頼・修正の推論もすべて数える（成功1件あたりの原価の分母は成功の数、分子はすべての推論）。
 */
export class EvalMeter implements InferenceProvider {
  readonly calls: CallRecord[] = [];
  constructor(
    private readonly inner: InferenceProvider,
    private readonly price: Pricing,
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
    const worst = worstCaseCallMicroYen(req, this.price);
    const t0 = performance.now();
    try {
      const r = await this.inner.complete(req);
      this.calls.push({
        ok: true,
        confirmed: r.usageConfirmed,
        notDispatched: false,
        inputTokens: r.usage.inputTokens,
        outputTokens: r.usage.outputTokens,
        costMicroYen: r.usageConfirmed ? costMicroYen(r.usage, this.price) : worst,
        latencyMs: Math.round(performance.now() - t0),
        finishReason: r.finishReason ?? null,
        schemaName: req.schemaName,
      });
      return r;
    } catch (err) {
      const e = err instanceof AiError ? err : null;
      const notDispatched = e?.dispatched === false;
      const confirmed = !!(e?.usageConfirmed && e.usage);
      this.calls.push({
        ok: false,
        confirmed,
        notDispatched,
        inputTokens: confirmed ? e!.usage!.inputTokens : 0,
        outputTokens: confirmed ? e!.usage!.outputTokens : 0,
        costMicroYen: notDispatched ? 0 : confirmed ? costMicroYen(e!.usage!, this.price) : worst,
        latencyMs: Math.round(performance.now() - t0),
        errorCode: e?.code ?? 'exception',
        schemaName: req.schemaName,
      });
      throw err;
    }
  }
}

/**
 * 推論の失敗を差し込む（モデルに依らない評価の条件）。壊れた JSON・途中で切れた出力は、実際に推論した上で
 * 本文を壊す（原価は発生する）。500・時間切れ・混雑は推論しない（届いた扱い・利用量は不明）。
 */
export class FaultInjector implements InferenceProvider {
  private n = 0;
  constructor(
    private readonly inner: InferenceProvider,
    private readonly faults: Fault[],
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
    this.n += 1;
    const fault = this.faults.find((f) => f.at === undefined || f.at === this.n);
    if (!fault) return this.inner.complete(req);
    const meta = { dispatched: true };
    switch (fault.kind) {
      case 'http_500':
        throw new AiError(
          'ai_unavailable',
          'AIサービスが応答できませんでした（500・評価の条件）',
          true,
          undefined,
          undefined,
          meta,
        );
      case 'rate_limited':
        throw new AiError(
          'ai_rate_limited',
          'AIサービスの利用が混み合っています（評価の条件）',
          true,
          undefined,
          undefined,
          meta,
        );
      case 'timeout':
        throw new AiError(
          'ai_timeout',
          'AIの応答が時間内に返りませんでした（評価の条件）',
          true,
          undefined,
          undefined,
          meta,
        );
      case 'invalid_json': {
        const r = await this.inner.complete(req);
        return { ...r, text: `了解しました。${r.text.slice(0, Math.floor(r.text.length / 3))}` };
      }
      case 'truncated': {
        const r = await this.inner.complete(req);
        return {
          ...r,
          text: r.text.slice(0, Math.floor(r.text.length / 2)),
          finishReason: 'length',
        };
      }
    }
  }
}
