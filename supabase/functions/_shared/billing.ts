import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { type Account, BillingError, exhausted, type Subscription, validateRenewal } from "./renewal.ts";

export const accountFields = "id,stripe_customer_id,stripe_subscription_id,subscription_status,subscription_start_date,subscription_end_date";
export function database() {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
type DB = ReturnType<typeof database>;

export function stripeClient(test: boolean) {
  const suffix = test ? "_TEST" : "";
  const key = Deno.env.get(`STRIPE_SECRET_KEY${suffix}`);
  const price = Deno.env.get(`STRIPE_PRICE_ID${suffix}`);
  if (!key?.match(test ? /^(sk|rk)_test_/ : /^(sk|rk)_live_/) || !price) {
    throw new Error("Billing mode not configured");
  }

  async function request<T>(path: string, fields?: Record<string, string>, idempotency?: string): Promise<T> {
    const response = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: fields ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${key}`,
        "Stripe-Version": "2025-06-30.basil",
        ...(idempotency && { "Idempotency-Key": idempotency }),
      },
      body: fields && new URLSearchParams(fields),
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!response.ok || (data.livemode != null && data.livemode !== !test)) {
      console.error("Stripe request failed", response.status, response.headers.get("request-id"));
      throw new Error("Stripe request failed");
    }
    return data;
  }
  const subscription = (id: string) => request<Subscription>(`subscriptions/${encodeURIComponent(id)}?expand[]=latest_invoice`);
  return { request, subscription, price };
}
type Stripe = ReturnType<typeof stripeClient>;

async function checkout(db: DB, stripe: Stripe, user: Account, email: string) {
  if (["active", "cancelling", "past_due"].includes(user.subscription_status ?? "")) {
    throw new BillingError("You already have a subscription. Manage it in Account settings.");
  }
  let customer = user.stripe_customer_id;
  if (!customer) {
    const created = await stripe.request<{ id: string }>("customers", {
      email, "metadata[supabase_user_id]": user.id,
    }, `customer-${user.id}`);
    customer = created.id;
    await db.from("users").update({ stripe_customer_id: customer }).eq("id", user.id)
      .is("stripe_customer_id", null).select("id").single().throwOnError();
  }
  const query = `customer=${encodeURIComponent(customer)}`;
  const sessions = await stripe.request<{ data: { id: string; mode: string; url: string; status: string }[] }>(
    `checkout/sessions?${query}&limit=1`,
  );
  const last = sessions.data[0];
  const existing = await stripe.request<{ data: { id: string }[] }>(`subscriptions?${query}&limit=1`);
  if (existing.data.length) throw new BillingError("An existing Stripe subscription was found. Refresh your account.");
  if (last?.status === "open" && last.mode === "subscription") return { url: last.url };
  const session = await stripe.request<{ url: string }>("checkout/sessions", {
    mode: "subscription", customer, "payment_method_types[0]": "card",
    "line_items[0][price]": stripe.price, "line_items[0][quantity]": "1",
    success_url: "https://crackinginterview.org/subscription/success?session_id={CHECKOUT_SESSION_ID}",
    cancel_url: "https://crackinginterview.org/subscription/cancelled",
    client_reference_id: user.id, "metadata[supabase_user_id]": user.id,
    allow_promotion_codes: "true", "automatic_tax[enabled]": "true", "customer_update[address]": "auto",
  }, `checkout-${customer}-${last?.id ?? "first"}`);
  return { url: session.url };
}

interface RenewalRequest {
  action: "checkout";
  periodStart: string;
}

export async function renew(db: DB, stripe: Stripe, user: Account, input: RenewalRequest) {
  if (!user.stripe_subscription_id || !user.stripe_customer_id ||
      input.action !== "checkout") throw new BillingError("Invalid renewal request.");
  const sub = await stripe.subscription(user.stripe_subscription_id);
  const { start, end, key } = validateRenewal(user, sub, stripe.price, input.periodStart, Date.now() / 1000);
  const from = new Date(start * 1000).toISOString();
  const to = new Date(end * 1000).toISOString();
  const { count } = await db.from("api_usage").select("*", { count: "exact", head: true })
    .eq("user_id", user.id).gte("created_at", from).lt("created_at", to).throwOnError();
  if (!exhausted(count ?? 0, 0)) {
    const { data } = await db.rpc("sum_audio_seconds", { p_user_id: user.id, p_start: from, p_end: to }).throwOnError();
    if (!exhausted(0, Number(data))) throw new BillingError("Neither monthly limit has been reached.");
  }
  const invoice = sub.latest_invoice;
  const expired = invoice?.status === "void" && invoice.billing_reason === "subscription_update";
  if (sub.pending_update || (!expired && invoice?.status !== "paid")) {
    if (sub.pending_update?.billing_cycle_anchor && invoice?.billing_reason === "subscription_update" &&
        invoice.status === "open" && invoice.hosted_invoice_url) return { url: invoice.hosted_invoice_url };
    throw new BillingError("A billing change or unpaid invoice needs attention. Check Manage Subscription.");
  }
  const customer = encodeURIComponent(sub.customer);
  const [subscriptions, unpaid, sessions] = await Promise.all([
    stripe.request<{ data: { id: string }[] }>(`subscriptions?customer=${customer}&limit=2`),
    stripe.request<{ data: { id: string }[] }>(`invoices?customer=${customer}&status=open&limit=1`),
    stripe.request<{ data: RenewalSession[]; has_more: boolean }>(
      `checkout/sessions?customer=${customer}&created[gte]=${start}&limit=100`),
  ]);
  if (subscriptions.data.length !== 1 || subscriptions.data[0].id !== sub.id || unpaid.data.length) {
    throw new BillingError("Check your existing subscriptions and invoices in Manage Subscription before renewing.");
  }
  if (sessions.has_more) throw new BillingError("Too many checkout attempts. Contact support.");
  const attempts = sessions.data.filter(s => s.metadata?.renewal_key === key);
  const completed = attempts.find(s => s.status === "complete");
  if (completed) {
    if (await paymentReversed(stripe, completed.payment_intent)) {
      throw new BillingError("Stripe returned the payment. Your subscription was not renewed. Contact support before retrying.");
    }
    return { processing: true };
  }
  const open = attempts.find(s => s.status === "open");
  if (open) return { url: open.url };

  // Checkout defaults to 24h and requires at least 30 minutes before expiration.
  const expires = end - 600;
  const remaining = expires - Date.now() / 1000;
  if (remaining < 1860) throw new BillingError("Your scheduled renewal is too close. Wait for your limits to reset.");
  const price = sub.items.data[0].price;
  const fields: Record<string, string> = {
    mode: "payment", customer: sub.customer, "payment_method_types[0]": "card",
    "line_items[0][price_data][product]": price.product,
    "line_items[0][price_data][currency]": price.currency,
    "line_items[0][price_data][unit_amount]": String(price.unit_amount),
    "line_items[0][quantity]": "1",
    "automatic_tax[enabled]": String(!!sub.automatic_tax?.enabled), "customer_update[address]": "auto",
    "metadata[renewal_key]": key, "metadata[renewal_subscription]": sub.id,
    "metadata[renewal_price]": price.id, "metadata[renewal_user]": user.id,
    "custom_text[submit][message]": "Renew Pro early. Both limits reset after payment. Unused time and allowances are not credited. Your next automatic charge is one month from payment.",
    success_url: "https://crackinginterview.org/subscription/success?session_id={CHECKOUT_SESSION_ID}",
    cancel_url: "https://crackinginterview.org/subscription/cancelled",
  };
  if (remaining <= 86400) fields.expires_at = String(expires);
  if (price.tax_behavior && price.tax_behavior !== "unspecified") {
    fields["line_items[0][price_data][tax_behavior]"] = price.tax_behavior;
  }
  const session = await stripe.request<RenewalSession>("checkout/sessions", fields,
    `checkout-${key}-${attempts[0]?.id ?? "first"}`);
  return { url: session.url };
}

export async function paymentReversed(stripe: Stripe, intent: string) {
  const payment = await stripe.request<{ latest_charge: { amount_refunded: number; disputed: boolean } | null }>(
    `payment_intents/${encodeURIComponent(intent)}?expand[]=latest_charge`,
  );
  if (!payment.latest_charge) throw new Error("Missing Checkout charge");
  return payment.latest_charge.amount_refunded > 0 || payment.latest_charge.disputed;
}

export interface RenewalSession {
  id: string;
  customer: string;
  mode: string;
  status: string;
  payment_status: string;
  payment_intent: string;
  amount_subtotal: number;
  currency: string;
  url: string | null;
  metadata: Record<string, string>;
}

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

export function billingHandler(kind: "checkout" | "portal" | "renew", test: boolean) {
  return async (req: Request) => {
    if (req.method === "OPTIONS") return new Response(null, { headers, status: 204 });
    if (req.method !== "POST") return new Response(null, { headers, status: 405 });
    try {
      const db = database();
      const jwt = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
      const auth = jwt && await db.auth.getUser(jwt);
      if (!auth || !auth.data.user?.email) {
        return Response.json({ error: "Please sign in again." }, { headers, status: 401 });
      }
      const { data: user } = await db.from("users").select(accountFields).eq("id", auth.data.user.id)
        .single().throwOnError();
      // Gate new billing requests, not delivery of previously issued Stripe events.
      if (test && (Deno.env.get("STRIPE_TEST_ENABLED") !== "true" || user.id !== Deno.env.get("STRIPE_TEST_USER_ID"))) {
        return Response.json({ error: "Test billing is restricted." }, { status: 403, headers });
      }
      const stripe = stripeClient(test);
      if (kind === "checkout") {
        return Response.json(await checkout(db, stripe, user, auth.data.user.email), { headers });
      }
      if (kind === "portal") {
        if (!user.stripe_customer_id) throw new BillingError("No Stripe account found.");
        const { url } = await stripe.request<{ url: string }>("billing_portal/sessions", {
          customer: user.stripe_customer_id, return_url: "https://crackinginterview.org/",
        });
        return Response.json({ url }, { headers });
      }
      if (!test && Deno.env.get("EARLY_RENEWAL_ENABLED") !== "true") {
        throw new BillingError("Early renewal isn’t available yet.");
      }
      return Response.json(await renew(db, stripe, user, await req.json()), { headers });
    } catch (err) {
      if (err instanceof BillingError) return Response.json({ error: err.message }, { status: 409, headers });
      console.error("Billing operation failed", kind, err instanceof Error ? err.name : "unknown");
      return Response.json({ error: "Could not confirm billing status. Check your account before retrying." }, { status: 503, headers });
    }
  };
}
