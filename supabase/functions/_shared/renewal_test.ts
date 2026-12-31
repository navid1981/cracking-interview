import { renew, type RenewalSession } from "./billing.ts";
import { applyRenewal } from "./billingWebhook.ts";
import { BillingError, type Subscription, subscriptionUpdate } from "./renewal.ts";

const start = Math.floor(Date.now() / 1000) - 86400;
const end = start + 28 * 86400;
const periodStart = new Date(start * 1000).toISOString();
const user = {
  id: "user", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1",
  subscription_status: "active", subscription_start_date: periodStart,
  subscription_end_date: new Date(end * 1000).toISOString(),
};
const sub: Subscription = {
  id: "sub_1", customer: "cus_1", status: "active", collection_method: "charge_automatically",
  items: { data: [{
    quantity: 1, current_period_start: start, current_period_end: end,
    price: { id: "price_1", product: "prod_1", unit_amount: 1200, currency: "usd", recurring: { interval: "month", interval_count: 1 } },
  }] },
  latest_invoice: { id: "in_1", status: "paid" },
};

function assert(condition: unknown) {
  if (!condition) throw new Error("Unexpected billing result");
}

function fixture(calls = 150, seconds = 0) {
  const subscription = structuredClone(sub);
  const subscriptions = [{ id: sub.id }];
  const unpaid: { id: string }[] = [];
  const sessions: RenewalSession[] = [];
  const charge = { amount_refunded: 0, disputed: false };
  const preview = { currency: "usd", subtotal: 1200, total: 0, amount_due: 0,
    lines: { has_more: false, data: [{ period: { end: end + 86400 } }] } };
  const updates: { path: string; key: string; body: Record<string, string> }[] = [];
  const query = {
    select: () => query, eq: () => query, gte: () => query, lt: () => query,
    throwOnError: () => ({ count: calls, data: seconds }),
  };
  const db = { from: () => query, rpc: () => query } as unknown as Parameters<typeof renew>[0];
  const stripe = {
    price: "price_1", subscription: async () => subscription,
    request: async (path: string, body: Record<string, string>, key: string) => {
      if (path.startsWith("subscriptions?")) return { data: subscriptions };
      if (path.startsWith("invoices?")) return { data: unpaid };
      if (path.startsWith("checkout/sessions?")) return { data: sessions };
      if (path === "payment_intents/pi_1?expand[]=latest_charge") return { latest_charge: charge };
      updates.push({ path, key, body });
      if (path === "checkout/sessions") return { url: "https://checkout.stripe.com/test" };
      if (path === "refunds") return {};
      if (path === "coupons") return { id: "prepaid" };
      if (path === "invoices/create_preview") return preview;
      assert(path === "subscriptions/sub_1");
      return { ...subscription, status: "active", trial_end: null,
        items: { data: [{ ...subscription.items.data[0], current_period_start: start + 86400, current_period_end: end + 86400 }] },
        latest_invoice: { id: "in_reset", status: "paid", amount_due: 0, amount_paid: 0, total: 0 },
        metadata: { renewal_start: body["metadata[renewal_start]"],
          renewal_session: body["metadata[renewal_session]"] } };
    },
  } as unknown as Parameters<typeof renew>[1];
  const run = (date = periodStart) => renew(db, stripe, user, {
    action: "checkout", periodStart: date,
  });
  return { run, subscription, updates, subscriptions, unpaid, sessions, stripe, preview, charge };
}

async function blocked(request: Promise<unknown>) {
  try { await request; } catch (err) {
    if (err instanceof BillingError) return;
    throw err;
  }
  throw new Error("Expected refusal");
}

const paid: RenewalSession = {
  id: "cs_1", customer: sub.customer, mode: "payment", status: "complete", payment_status: "paid",
  payment_intent: "pi_1", amount_subtotal: 1200, currency: "usd", url: null,
  metadata: { renewal_key: `renew-sub_1-${start}`, renewal_price: "price_1",
    renewal_user: user.id, renewal_subscription: sub.id },
};

Deno.test("either limit opens one-time checkout with the Stripe price and stable retry key", async () => {
  for (const f of [fixture(), fixture(0, 36000)]) {
    await blocked(f.run(new Date(0).toISOString()));
    assert(!f.updates.length);
    await Promise.all([f.run(), f.run()]);
    const [first, second] = f.updates;
    assert(first.key === second.key && first.body["metadata[renewal_key]"] === paid.metadata.renewal_key);
    assert(first.path === "checkout/sessions" && first.body.mode === "payment");
    assert(first.body["line_items[0][price_data][unit_amount]"] === "1200");
    f.sessions.push({ ...paid, status: "open", url: "existing" });
    assert((await f.run()).url === "existing");
    f.sessions[0] = paid;
    assert("processing" in await f.run() && f.updates.length === 2);
  }
});

Deno.test("paid checkout resets the active cycle once without another charge or trial", async () => {
  const f = fixture();
  const now = start + 86400;
  for (const bad of [{ payment_status: "unpaid" }, { customer: "other" }, { mode: "subscription" }]) {
    assert(!await applyRenewal(f.stripe, user, sub, { ...paid, ...bad }, now));
  }
  const updated = await applyRenewal(f.stripe, user, sub, paid, now);
  if (!updated) throw new Error("Missing subscription");
  const update = subscriptionUpdate(user, updated);
  assert(update?.subscription_start_date === new Date(now * 1000).toISOString());
  assert(updated.status === "active" && !updated.trial_end && update?.subscription_status === "active");
  await applyRenewal(f.stripe, user, updated, paid, now);
  const [coupon, preview, reset] = f.updates;
  assert(f.updates.length === 3 && reset.path === "subscriptions/sub_1");
  assert(coupon.body.duration === "once" && coupon.body.percent_off === "100");
  assert(coupon.body.max_redemptions === "1" && coupon.body["applies_to[products][0]"] === "prod_1");
  assert(preview.body["discounts[0][coupon]"] === "prepaid" && reset.body["discounts[0][coupon]"] === "prepaid");
  assert(reset.body.proration_behavior === "none" && reset.body.billing_cycle_anchor === "now" && !reset.body.trial_end);
});

Deno.test("a nonzero, negative or unrelated preview refunds the Checkout without changing the subscription", async () => {
  for (const change of [{ total: 1 }, { total: -1 }, { amount_due: 100 }, { subtotal: 1450 }, { currency: "eur" }]) {
    const f = fixture();
    Object.assign(f.preview, change);
    assert(!await applyRenewal(f.stripe, user, sub, paid, start + 86400));
    assert(f.updates.at(-1)?.path === "refunds" && !f.updates.some(u => u.path.startsWith("subscriptions/")));
  }
});

Deno.test("previous prepaid trial ends only at the next paid early renewal", async () => {
  const f = fixture();
  Object.assign(f.subscription, { status: "trialing", trial_end: end,
    metadata: { renewal_session: "cs_old", renewal_start: String(start), renewal_end: String(end) } });
  assert(subscriptionUpdate(user, f.subscription)?.subscription_status === "active");
  const updated = await applyRenewal(f.stripe, user, f.subscription, paid, start + 86400);
  assert(updated?.status === "active" && f.updates.at(-1)?.body.trial_end === "now");
});

Deno.test("cancellation while checkout is open refunds instead of renewing", async () => {
  const f = fixture();
  f.subscription.cancel_at_period_end = true;
  assert(!await applyRenewal(f.stripe, user, f.subscription, paid, start + 86400));
  assert(f.updates.length === 1 && f.updates[0].path === "refunds");
  f.subscription.cancel_at_period_end = false;
  f.charge.amount_refunded = 1200;
  f.sessions.push(paid);
  assert(!await applyRenewal(f.stripe, user, f.subscription, paid, start + 86400));
  await blocked(f.run());
  assert(f.updates.length === 1);
});

Deno.test("quota, ownership, cancellation, pricing and unpaid invoices fail closed", async () => {
  await blocked(fixture(149, 35999).run());
  const duplicate = fixture();
  duplicate.subscriptions.push({ id: "sub_other" });
  await blocked(duplicate.run());
  const unpaid = fixture();
  unpaid.unpaid.push({ id: "in_other" });
  await blocked(unpaid.run());
  for (const change of [{ customer: "other" }, { discounts: ["existing"] }, { cancel_at_period_end: true }, { cancel_at: end },
    { status: "past_due" }, { latest_invoice: { status: "open", id: "in_2" } }]) {
    const f = fixture();
    Object.assign(f.subscription, change);
    await blocked(f.run());
    assert(!f.updates.length);
  }
  const wrong = fixture();
  wrong.subscription.items.data[0].price.id = "price_other";
  await blocked(wrong.run());
});

Deno.test("pending authentication reuses Stripe invoice and preserves the paid period", async () => {
  const f = fixture();
  f.subscription.pending_update = { billing_cycle_anchor: start + 1000 };
  f.subscription.latest_invoice = {
    id: "in_2", status: "open", hosted_invoice_url: "https://invoice.stripe.com/i/test", billing_reason: "subscription_update",
  };
  assert("url" in await f.run() && !f.updates.length);
  assert(subscriptionUpdate(user, f.subscription) === null);
});

Deno.test("only paid periods advance usage; stale deletion and unpaid updates do not reset usage", () => {
  assert(subscriptionUpdate(user, { ...sub, id: "old", status: "canceled" }) === null);
  assert(subscriptionUpdate(user, { ...sub, latest_invoice: { id: "in_2", status: "open" } }) === null);
  assert(subscriptionUpdate(user, { ...sub, cancel_at: end })?.subscription_status === "cancelling");
  assert(subscriptionUpdate(user, { ...sub, status: "past_due" })?.subscription_status === "past_due");
  const paid = structuredClone(sub);
  paid.items.data[0].current_period_start = start + 86400;
  paid.items.data[0].current_period_end = end + 86400;
  const update = subscriptionUpdate(user, paid);
  assert(update?.subscription_start_date === new Date((start + 86400) * 1000).toISOString());
  assert(subscriptionUpdate({ ...user, subscription_start_date: update!.subscription_start_date! }, sub) === null);
});
