import { getConfig } from '../config';
import { OpenAiCompatibleProvider, type InferenceProvider } from './provider';
import { SimulatedProvider } from './simulated';

export { CATALOG_VERSION } from './catalog';
export { PROMPT_VERSION } from './prompts';

/** 設定に応じた推論の実装。staging/production は設定検査で simulated を拒否済み */
export function getProvider(): InferenceProvider {
  const c = getConfig();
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

export function aiPricing() {
  const c = getConfig();
  return {
    inputYenPerMTok: c.AI_PRICE_INPUT_YEN_PER_MTOK,
    outputYenPerMTok: c.AI_PRICE_OUTPUT_YEN_PER_MTOK,
  };
}
