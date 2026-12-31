import { accountFields, database, paymentReversed, type RenewalSession, stripeClient } from "./billing.ts";
import { type Account, period, prepaid, type Subscription, subscriptionUpdate } from "./renewal.ts";

export async function applyRenewal(stripe: ReturnType<typeof stripeClient>, user: Account,
  sub: Subscription, session: RenewalSession, paidAt: number) {
  const meta = session.metadata;
  if (session.mode !== "payment" || session.status !== "complete" || session.payment_status !== "paid" ||
      !session.payment_intent || session.customer !== sub.customer || sub.customer !== user.stripe_customer_id ||
      meta.renewal_user !== user.id || meta.renewal_subscription !== sub.id ||
      !Number.isSafeInteger(paidAt)) return null;
  // Stripe may retry after the subscription changed but before the database write succeeded.
  if (sub.metadata?.renewal_session === session.id) return sub;
  // A replay retains the original "paid" snapshot even after a refund.
  if (await paymentReversed(stripe, session.payment_intent)) return null;
  const { start, end } = period(sub);
  if (meta.renewal_key !== `renew-${sub.id}-${start}`) {
    // Never silently acknowledge an unapplied payment or refund an old replay.
    if (Number(sub.metadata?.renewal_start) > paidAt) return null;
    throw new Error("Paid checkout needs reconciliation: billing period changed");
  }
  const item = sub.items.data[0];
  const refund = async () => {
    await stripe.request("refunds", { payment_intent: session.payment_intent }, `refund-${session.id}`);
    return null;
  };
  if (user.stripe_subscription_id !== sub.id || sub.cancel_at_period_end || sub.cancel_at ||
      sub.pause_collection || sub.schedule || sub.pending_update ||
      sub.discounts?.length || sub.collection_method !== "charge_automatically" ||
      !(sub.status === "active" || prepaid(sub)) ||
      sub.items.data.length !== 1 || item.quantity !== 1 || meta.renewal_price !== item.price.id ||
      session.currency !== "usd" || session.amount_subtotal !== item.price.unit_amount ||
      paidAt <= start || paidAt >= end || Date.now() / 1000 >= end) {
    // The customer can cancel or change plans while the browser is open.
    return refund();
  }
  // Checkout collected the product and tax. Offset just this product on the
  // reset invoice, never the customer's balance or a later renewal.
  const coupon = await stripe.request<{ id: string }>("coupons", {
    name: "Prepaid via Checkout", duration: "once", percent_off: "100",
    max_redemptions: "1", "applies_to[products][0]": item.price.product,
  }, `prepaid-${session.id}`);
  const reset = prepaid(sub) ? "trial_end" : "billing_cycle_anchor";
  const preview = await stripe.request<{
    total: number; amount_due: number; subtotal: number; currency: string;
    lines: { data: { period: { end: number } }[]; has_more: boolean };
  }>("invoices/create_preview", {
    subscription: sub.id, customer: sub.customer, "discounts[0][coupon]": coupon.id,
    "subscription_details[proration_behavior]": "none",
    [`subscription_details[${reset}]`]: "now",
  });
  if (preview.total !== 0 || preview.amount_due !== 0 || preview.currency !== session.currency ||
      preview.subtotal !== session.amount_subtotal || preview.lines.has_more ||
      preview.lines.data.length !== 1 || !(preview.lines.data[0].period.end > end)) return refund();
  const updated = await stripe.request<Subscription>(`subscriptions/${encodeURIComponent(sub.id)}`, {
    [reset]: "now", proration_behavior: "none", "expand[]": "latest_invoice",
    "discounts[0][coupon]": coupon.id, payment_behavior: "error_if_incomplete",
    "metadata[renewal_session]": session.id, "metadata[renewal_start]": String(paidAt),
    "metadata[renewal_end]": "",
  }, `apply-${meta.renewal_key}`);
  const invoice = updated.latest_invoice;
  if (updated.status !== "active" || updated.metadata?.renewal_session !== session.id ||
      !invoice || invoice.id === sub.latest_invoice?.id || invoice.status !== "paid" ||
      invoice.amount_due !== 0 || invoice.amount_paid !== 0 || invoice.total !== 0 ||
      period(updated).start <= start || period(updated).end <= end) {
    throw new Error("Unconfirmed prepaid period");
  }
  return updated;
}

async function verified(body: string, signature: string, secret: string) {
  const parts = signature.split(",");
  const timestamp = parts.find((part) => part.startsWith("t="))?.slice(2);
  if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  for (const part of parts) {
    if (!/^v1=[a-f0-9]{64}$/.test(part)) continue;
    const bytes = Uint8Array.from(part.slice(3).match(/../g)!, (hex) => parseInt(hex, 16));
    if (await crypto.subtle.verify("HMAC", key, bytes, enc.encode(`${timestamp}.${body}`))) return true;
  }
  return false;
}

export function webhookHandler(test: boolean) {
  return async (req: Request) => {
    const body = await req.text();
    const secret = Deno.env.get(test ? "STRIPE_WEBHOOK_SECRET_TEST" : "STRIPE_WEBHOOK_SECRET");
    if (!secret || !await verified(body, req.headers.get("stripe-signature") ?? "", secret)) {
      return new Response("Invalid signature", { status: 400 });
    }
    const event = JSON.parse(body);
    if (event.livemode !== !test) return new Response("Wrong mode", { status: 400 });
    const obj = event.data.object;
    const renewal = event.type === "checkout.session.completed" && obj.mode === "payment" &&
      obj.metadata?.renewal_key;
    const id = renewal ? obj.metadata.renewal_subscription
      : event.type.startsWith("customer.subscription.") ? obj.id
      : event.type === "checkout.session.completed" ? obj.subscription
      : ["invoice.payment_succeeded", "invoice.paid", "invoice.payment_failed"].includes(event.type)
      ? obj.parent?.subscription_details?.subscription ?? obj.subscription : null;
    const ok = () => Response.json({ received: true });
    if (!id || !obj.customer) return ok();
    try {
      const db = database();
      const stripe = stripeClient(test);
      const { data: linked } = await db.from("users").select(accountFields)
        .eq("stripe_customer_id", obj.customer).maybeSingle().throwOnError();
      let user: Account | null = linked;
      // v1 can finish Checkout even if its initial customer-ID write failed.
      // Never move an existing link or recover from a one-time payment.
      if (!user) {
        if (event.type !== "checkout.session.completed" || obj.mode !== "subscription" ||
            !["paid", "no_payment_required"].includes(obj.payment_status)) return ok();
        const reference = obj.client_reference_id || obj.metadata?.supabase_user_id;
        if (!reference || (obj.metadata?.supabase_user_id && obj.metadata.supabase_user_id !== reference) ||
            (test && reference !== Deno.env.get("STRIPE_TEST_USER_ID"))) return ok();
        const { data: candidate } = await db.from("users").select(accountFields)
          .eq("id", reference).is("stripe_customer_id", null).maybeSingle().throwOnError();
        if (!candidate) return ok();
        const customer = await stripe.request<{ id: string; metadata?: Record<string, string> }>(
          `customers/${encodeURIComponent(obj.customer)}`,
        );
        if (customer.id !== obj.customer || customer.metadata?.supabase_user_id !== candidate.id) return ok();
        user = { ...candidate, stripe_customer_id: customer.id };
      }
      if (test && user.id !== Deno.env.get("STRIPE_TEST_USER_ID")) return ok();
      const current = await stripe.subscription(id);
      if (current.id !== id || current.customer !== user.stripe_customer_id) return ok();
      if (!linked) {
        if (current.items.data[0]?.price.id !== stripe.price) return ok();
        if (current.status === "incomplete" || (current.status === "active" && current.latest_invoice?.status !== "paid")) {
          throw new Error("Waiting for Stripe payment confirmation");
        }
        if (current.status !== "active") return ok();
      }
      const sub = renewal ? await applyRenewal(stripe, user, current, obj, event.created) : current;
      if (!sub) return ok();
      const update = subscriptionUpdate(user, sub);
      if (!update) return ok();
      if (user.stripe_subscription_id !== id) {
        if (sub.items.data[0]?.price.id !== stripe.price) return ok();
        if (user.stripe_subscription_id) {
          const previous = await stripe.subscription(user.stripe_subscription_id);
          if (!["canceled", "incomplete_expired"].includes(previous.status)) return ok();
        }
      }
      // A concurrent webhook may have moved this user to a new period or plan.
      // Ask Stripe to retry in that case instead of overwriting the newer state.
      const patch = linked ? update : { ...update, stripe_customer_id: obj.customer };
      let query = db.from("users").update(patch).eq("id", user.id);
      query = linked ? query.eq("stripe_customer_id", obj.customer) : query.is("stripe_customer_id", null);
      for (const field of ["stripe_subscription_id", "subscription_start_date", "subscription_status"] as const) {
        query = user[field] == null ? query.is(field, null) : query.eq(field, user[field]);
      }
      await query.select("id").single().throwOnError();
      return ok();
    } catch {
      console.error("Stripe reconciliation failed", event.id);
      return new Response("Retry reconciliation", { status: 500 });
    }
  };
}
