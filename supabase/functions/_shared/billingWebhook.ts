import { accountFields, database, type RenewalSession, stripeClient } from "./billing.ts";
import { type Account, period, type Subscription, subscriptionUpdate } from "./renewal.ts";

// Clamp Jan 31 to Feb 28/29 rather than overflowing into March.
function nextMonth(seconds: number) {
  const date = new Date(seconds * 1000);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + 2, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.getTime() / 1000;
}

export async function applyRenewal(stripe: ReturnType<typeof stripeClient>, user: Account,
  sub: Subscription, session: RenewalSession, paidAt: number) {
  const meta = session.metadata;
  if (session.mode !== "payment" || session.status !== "complete" || session.payment_status !== "paid" ||
      !session.payment_intent || session.customer !== sub.customer || sub.customer !== user.stripe_customer_id ||
      meta.renewal_user !== user.id || meta.renewal_subscription !== sub.id ||
      !Number.isSafeInteger(paidAt)) return null;
  // Stripe may retry after the subscription changed but before the database write succeeded.
  if (sub.metadata?.renewal_session === session.id) return sub;
  const { start, end } = period(sub);
  if (meta.renewal_key !== `renew-${sub.id}-${start}`) {
    // Never silently acknowledge an unapplied payment or refund an old replay.
    if (Number(sub.metadata?.renewal_start) > paidAt) return null;
    throw new Error("Paid checkout needs reconciliation: billing period changed");
  }
  const item = sub.items.data[0];
  if (user.stripe_subscription_id !== sub.id || sub.cancel_at_period_end || sub.cancel_at ||
      sub.pause_collection || sub.schedule || sub.pending_update ||
      !(sub.status === "active" || (sub.status === "trialing" && sub.metadata?.renewal_session)) ||
      sub.items.data.length !== 1 || item.quantity !== 1 || meta.renewal_price !== item.price.id ||
      session.currency !== "usd" || session.amount_subtotal !== item.price.unit_amount ||
      paidAt <= start || paidAt >= end || Date.now() / 1000 >= end) {
    // The customer can cancel or change plans while the browser is open.
    await stripe.request("refunds", { payment_intent: session.payment_intent }, `refund-${session.id}`);
    return null;
  }
  const until = String(nextMonth(paidAt));
  // Checkout already collected this month. A no-proration trial defers the
  // existing subscription's next debit without creating another subscription.
  const updated = await stripe.request<Subscription>(`subscriptions/${encodeURIComponent(sub.id)}`, {
    trial_end: until, proration_behavior: "none", "expand[]": "latest_invoice",
    "metadata[renewal_session]": session.id, "metadata[renewal_start]": String(paidAt),
    "metadata[renewal_end]": until,
  }, `apply-${meta.renewal_key}`);
  if (updated.status !== "trialing" || updated.trial_end !== Number(until) ||
      updated.metadata?.renewal_session !== session.id) throw new Error("Unconfirmed prepaid period");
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
      const { data: user } = await db.from("users").select(accountFields)
        .eq("stripe_customer_id", obj.customer).maybeSingle().throwOnError();
      if (!user || (test && user.id !== Deno.env.get("STRIPE_TEST_USER_ID"))) return ok();
      const current = await stripe.subscription(id);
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
      let query = db.from("users").update(update).eq("id", user.id).eq("stripe_customer_id", obj.customer);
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
