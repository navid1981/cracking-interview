import { PRO_MONTHLY_AUDIO_SECONDS, PRO_MONTHLY_REQUEST_LIMIT } from "./limits.ts";

export class BillingError extends Error {}

export interface Account {
  id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  subscription_start_date: string | null;
  subscription_end_date: string | null;
}

interface Period {
  current_period_start?: number;
  current_period_end?: number;
}

export interface Subscription extends Period {
  id: string;
  metadata?: Record<string, string>;
  trial_end?: number | null;
  discounts?: string[];
  automatic_tax?: { enabled: boolean };
  customer: string;
  status: string;
  cancel_at?: number | null;
  cancel_at_period_end?: boolean;
  pending_update?: { billing_cycle_anchor?: number } | null;
  pause_collection?: unknown;
  schedule?: string | null;
  collection_method: string;
  latest_invoice: { id: string; status: string; hosted_invoice_url?: string; billing_reason?: string;
    total?: number; amount_due?: number; amount_paid?: number } | null;
  items: { data: (Period & {
    quantity: number;
    price: { id: string; product: string; tax_behavior?: string; unit_amount: number; currency: string; recurring?: { interval: string; interval_count: number } };
  })[] };
}

// Read-only compatibility for periods issued before the active-cycle cutover.
export function prepaid(s: Subscription) {
  return s.status === "trialing" && !!s.metadata?.renewal_session &&
    Number(s.metadata.renewal_end) === s.trial_end && Number(s.metadata.renewal_start) > 0;
}

export function period(s: Subscription) {
  if (prepaid(s)) return { start: Number(s.metadata!.renewal_start), end: s.trial_end! };
  const item = s.items.data[0];
  const start = Number(item?.current_period_start ?? s.current_period_start);
  const end = Number(item?.current_period_end ?? s.current_period_end);
  if (!(start > 0 && end > start)) throw new Error("Invalid Stripe period");
  return { start, end };
}

export function exhausted(calls: number, seconds: number) {
  return calls >= PRO_MONTHLY_REQUEST_LIMIT || seconds >= PRO_MONTHLY_AUDIO_SECONDS;
}

export function validateRenewal(user: Account, s: Subscription, priceId: string, expectedStart: string, now: number) {
  const { start, end } = period(s);
  const item = s.items.data[0];
  const price = item.price;
  if (s.discounts?.length) {
    throw new BillingError("Early renewal is unavailable while a subscription discount is active.");
  }
  if (user.subscription_status !== "active" || (s.status !== "active" && !prepaid(s)) ||
      s.customer !== user.stripe_customer_id || s.id !== user.stripe_subscription_id ||
      s.cancel_at_period_end || s.cancel_at != null || s.pause_collection || s.schedule ||
      s.collection_method !== "charge_automatically") {
    throw new BillingError("Check your plan in Manage Subscription before renewing.");
  }
  if (s.items.data.length !== 1 || item.quantity !== 1 || price.id !== priceId ||
      price.currency !== "usd" || !Number.isSafeInteger(price.unit_amount) || price.unit_amount <= 0 ||
      price.recurring?.interval !== "month" || price.recurring.interval_count !== 1) {
    throw new BillingError("This subscription doesn’t match the configured monthly Pro plan. Check Manage Subscription.");
  }
  if (Date.parse(expectedStart) !== start * 1000 ||
      Date.parse(user.subscription_start_date ?? "") !== start * 1000 ||
      Date.parse(user.subscription_end_date ?? "") !== end * 1000 ||
      start >= now || end <= now + 60) {
    throw new BillingError("Your billing period is changing. Refresh your account before renewing.");
  }
  return { start, end, key: `renew-${s.id}-${start}` };
}

// Reconcile the current Stripe object, never an out-of-order event snapshot.
export function subscriptionUpdate(user: Account, s: Subscription) {
  if (user.stripe_customer_id !== s.customer) return null;
  const same = user.stripe_subscription_id === s.id;
  if (s.status === "canceled" || s.status === "incomplete_expired") {
    return same ? { subscription_status: "cancelled", subscription_tier: "free" } : null;
  }
  if (s.pending_update || s.status === "incomplete") return null;
  if (s.status !== "active" && !prepaid(s)) {
    return same ? { subscription_status: "past_due" } : null;
  }
  if (!prepaid(s) && s.latest_invoice?.status !== "paid") return null;
  const { start, end } = period(s);
  if (user.subscription_start_date && Date.parse(user.subscription_start_date) > start * 1000) return null;
  return {
    stripe_subscription_id: s.id,
    subscription_status: s.cancel_at_period_end || s.cancel_at != null ? "cancelling" : "active",
    subscription_tier: "pro",
    subscription_start_date: new Date(start * 1000).toISOString(),
    subscription_end_date: new Date(end * 1000).toISOString(),
  };
}
