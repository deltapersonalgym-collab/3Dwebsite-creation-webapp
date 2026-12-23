import { getConfig, type AppConfig } from '../config';
import type { Pricing } from './budget';
import { OpenAiCompatibleProvider, type InferenceProvider } from './provider';
import { SimulatedProvider } from './simulated';

export { CATALOG_VERSION } from './catalog';
export { PROMPT_VERSION } from './prompts';

/** Whether the product has AI at all. `AI_ENABLED` only pauses it: screens then still show it */
export const hasAi = (config: Pick<AppConfig, 'AI_DRIVER'> = getConfig()) =>
  config.AI_DRIVER !== 'none';

/** 設定に応じた推論の実装。staging/production は設定検査で simulated を拒否済み */
export function getProvider(): InferenceProvider {
  const c = getConfig();
  if (!hasAi(c)) throw new Error('この環境では AI を使いません（AI_DRIVER=none）');
  if (c.AI_DRIVER === 'openai_compatible') {
    if (!c.AI_BASE_URL || !c.AI_MODEL)
      throw new Error('AI_BASE_URL と AI_MODEL を設定してください（AI_DRIVER=openai_compatible）');
    return new OpenAiCompatibleProvider({
      baseUrl: c.AI_BASE_URL,
      apiKey: c.AI_API_KEY,
      model: c.AI_MODEL,
      revision: c.AI_MODEL_REVISION ?? null,
      responseFormat: c.AI_RESPONSE_FORMAT,
      timeoutMs: c.AI_TIMEOUT_MS,
      clientRequestIdHeader: c.AI_CLIENT_REQUEST_ID_HEADER || null,
      extraBody: c.AI_REQUEST_EXTRA,
    });
  }
  return new SimulatedProvider({ latencyMs: c.AI_SIM_LATENCY_MS, timeoutMs: c.AI_TIMEOUT_MS });
}

/**
 * 設定の単価。入力・出力のどちらかが未設定なら null（単価が分からない）。0 は明示の無料で、未設定とは
 * 区別する（P1-A-002）
 */
export function aiPricing(): Pricing | null {
  const c = getConfig();
  const input = c.AI_PRICE_INPUT_YEN_PER_MTOK;
  const output = c.AI_PRICE_OUTPUT_YEN_PER_MTOK;
  if (input === undefined || output === undefined) return null;
  return { inputYenPerMTok: input, outputYenPerMTok: output };
}

/**
 * 推論に使う単価。実推論は入力・出力の単価が両方とも決まっていなければ null で、呼び出し側は推論を始めない
 * （推論の記録に「単価が分からない」を 0 円として残さない。P1-A-002）。模擬の推論（simulated）は推論サービスが
 * なく原価もないので、未設定の単価を 0 にする（設定した単価は原価の計算の確かめに使う）
 */
export function dispatchPricing(simulated: boolean): Pricing | null {
  if (!simulated) return aiPricing();
  const c = getConfig();
  return {
    inputYenPerMTok: c.AI_PRICE_INPUT_YEN_PER_MTOK ?? 0,
    outputYenPerMTok: c.AI_PRICE_OUTPUT_YEN_PER_MTOK ?? 0,
  };
}
