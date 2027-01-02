import { getConfig, hasAi, type AppConfig } from '../config';
import { AppError } from '../errors';
import { StripeClient, type StripeOptions } from './stripe';

/** This deployment manages contracts and takes payments (BILLING_DRIVER=stripe) */
export function billingManaged(config: AppConfig = getConfig()): boolean {
  return config.BILLING_DRIVER === 'stripe';
}

/** AI for one person on Free, in yen a month (D-13). 0: only paid plans have it. null: the product has none here */
export const freeAiYen = (config: AppConfig = getConfig()): number | null =>
  hasAi(config) ? (config.AI_FREE_ALLOWANCE_YEN ?? 0) : null;

/** Everybody who comes can have a site made by the AI, also without paying. The front page offers it only then */
export const aiForEverybody = (config: AppConfig = getConfig()): boolean =>
  (freeAiYen(config) ?? 0) > 0;

/** The connection to Stripe. Tests point STRIPE_API_BASE at the fake Stripe */
export function stripeClient(
  config: AppConfig = getConfig(),
  opts: Pick<StripeOptions, 'timeoutMs' | 'maxAttempts' | 'timeLeftMs'> = {},
): StripeClient {
  if (!billingManaged(config) || !config.STRIPE_SECRET_KEY)
    throw new AppError(
      503,
      'billing_unavailable',
      'この環境では決済サービスを設定していません。お申し込みは運営者にお問い合わせください',
    );
  return new StripeClient({
    secretKey: config.STRIPE_SECRET_KEY,
    apiBase: config.STRIPE_API_BASE,
    ...opts,
  });
}
