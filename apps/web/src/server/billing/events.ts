/**
 * The Stripe events that make us fetch the state of a customer again. `billing setup` subscribes the webhook endpoint
 * to exactly this list. The receiver records any other type and does nothing with it.
 */
export const HANDLED_STRIPE_EVENTS = [
  'checkout.session.completed',
  'checkout.session.expired',
  // The customer chose another card in the portal (T-106)
  'customer.updated',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
  'invoice.created',
  'invoice.finalized',
  'invoice.paid',
  'invoice.payment_succeeded',
  'invoice.payment_failed',
  'invoice.payment_action_required',
  'invoice.updated',
  'invoice.voided',
  'invoice.marked_uncollectible',
  'charge.refunded',
  // A change of plan that waits for the end of the period (T-100)
  'subscription_schedule.updated',
  'subscription_schedule.released',
  'subscription_schedule.canceled',
  'subscription_schedule.aborted',
  'subscription_schedule.completed',
] as const;

const HANDLED: ReadonlySet<string> = new Set(HANDLED_STRIPE_EVENTS);
export const isHandledStripeEvent = (type: string): boolean => HANDLED.has(type);
