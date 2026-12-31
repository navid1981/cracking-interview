import { webhookHandler } from "./billingWebhook.ts";
import type { Account } from "./renewal.ts";

function check(condition: unknown, label: string) {
  if (!condition) throw new Error(label);
}

// Exercise the real signature verifier and PostgREST filters, with no external IO.
async function fixture(test = false) {
  const user: Account = {
    id: "user_1", stripe_customer_id: null, stripe_subscription_id: null,
    subscription_status: "free", subscription_start_date: null, subscription_end_date: null,
  };
  const customer = { id: "cus_1", metadata: { supabase_user_id: user.id } };
  const item = { price: { id: "price_1" }, current_period_start: 1700000000, current_period_end: 1702592000 };
  const sub = { id: "sub_1", customer: customer.id, status: "active", cancel_at_period_end: false,
    items: { data: [item] }, latest_invoice: { status: "paid" } };
  const checkout = { mode: "subscription", customer: customer.id, subscription: sub.id,
    client_reference_id: user.id, metadata: { supabase_user_id: user.id }, payment_status: "paid" };
  const env: Record<string, string> = {
    SUPABASE_URL: "https://mock.invalid", SUPABASE_SERVICE_ROLE_KEY: "fixture",
    STRIPE_SECRET_KEY: "sk_live_fixture", STRIPE_SECRET_KEY_TEST: "sk_test_fixture",
    STRIPE_PRICE_ID: item.price.id, STRIPE_PRICE_ID_TEST: item.price.id,
    STRIPE_WEBHOOK_SECRET: "fixture-live", STRIPE_WEBHOOK_SECRET_TEST: "fixture-test",
    STRIPE_TEST_USER_ID: user.id,
  };
  const writes: Record<string, unknown>[] = [];
  const realGet = Deno.env.get;
  const realFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  const secret = test ? env.STRIPE_WEBHOOK_SECRET_TEST : env.STRIPE_WEBHOOK_SECRET;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const handler = webhookHandler(test);
  const send = async (type: string, object: object, valid = true, live = !test) => {
    const t = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ id: "evt_fixture", created: t, type, livemode: live, data: { object } });
    const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode(`${t}.${body}`));
    const sig = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
    Deno.env.get = name => env[name];
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === "api.stripe.com" && init?.method === "GET") {
        if (url.pathname === "/v1/subscriptions/sub_1") return Response.json(sub);
        if (url.pathname === "/v1/customers/cus_1") return Response.json(customer);
      }
      if (url.hostname !== "mock.invalid" || url.pathname !== "/rest/v1/users") {
        return new Response(null, { status: 400 });
      }
      const matches = Object.entries(user).every(([field, value]) => {
        const filter = url.searchParams.get(field);
        return !filter || filter === (value === null ? "is.null" : `eq.${value}`);
      });
      if (init?.method === "PATCH") {
        if (!matches) return new Response(null, { status: 406 });
        const patch = JSON.parse(String(init.body));
        writes.push(patch);
        Object.assign(user, patch);
        return Response.json({ id: user.id });
      }
      return Response.json(matches ? [user] : []);
    };
    try {
      const response = await handler(new Request("https://mock.invalid/webhook", {
        method: "POST", body, headers: { "stripe-signature": `t=${t},v1=${valid ? sig : "invalid"}` },
      }));
      return response.status;
    } finally {
      Deno.env.get = realGet;
      globalThis.fetch = realFetch;
    }
  };
  return { user, sub, customer, item, checkout, env, writes, send };
}

Deno.test("v1 paid checkout repairs a missing customer and period atomically from either reference", async () => {
  for (const omit of ["metadata", "client_reference_id", "neither"]) {
    const f = await fixture();
    const checkout = { ...f.checkout, [omit]: undefined };
    check(await f.send("customer.subscription.created", f.sub) === 200, "early subscription event");
    check(await f.send("checkout.session.completed", checkout) === 200, "checkout");
    check(f.writes.length === 1 && f.writes[0].stripe_customer_id === "cus_1", "customer not recovered");
    check(f.user.stripe_subscription_id === "sub_1" && f.user.subscription_status === "active", "paid plan");
    check(Date.parse(f.user.subscription_end_date!) === f.item.current_period_end * 1000, "period");
    check(await f.send("checkout.session.completed", checkout) === 200, "duplicate checkout");
  }
});

Deno.test("missing links never override another customer or grant unpaid, unrelated or unverified access", async () => {
  for (const scenario of ["linked", "conflict", "customer", "unpaid", "price", "owner", "test-user", "payment"]) {
    const f = await fixture(scenario === "test-user");
    if (scenario === "linked") f.user.stripe_customer_id = "cus_other";
    if (scenario === "conflict") f.checkout.metadata.supabase_user_id = "other";
    if (scenario === "customer") f.customer.metadata.supabase_user_id = "other";
    if (scenario === "unpaid") f.sub.latest_invoice.status = "open";
    if (scenario === "price") f.item.price.id = "price_other";
    if (scenario === "owner") f.sub.customer = "cus_other";
    if (scenario === "test-user") f.env.STRIPE_TEST_USER_ID = "other";
    if (scenario === "payment") f.checkout.mode = "payment";
    await f.send("checkout.session.completed", f.checkout);
    check(!f.writes.length, scenario);
  }
  const f = await fixture();
  check(await f.send("checkout.session.completed", f.checkout, false) === 400, "signature");
  check(await f.send("checkout.session.completed", f.checkout, true, false) === 400, "wrong mode");
  check(!f.writes.length, "rejected requests must not write");
});

Deno.test("linked v1/v2 customers retain lifecycle handling across price and invoice schema changes", async () => {
  for (const test of [false, true]) {
    const f = await fixture(test);
    f.user.stripe_customer_id = f.customer.id;
    const event = async (type: string, obj: object, status: string) => {
      check(await f.send(type, obj) === 200 && f.user.subscription_status === status, type);
    };
    await event("checkout.session.completed", { ...f.checkout, payment_status: "no_payment_required" }, "active");
    f.env[test ? "STRIPE_PRICE_ID_TEST" : "STRIPE_PRICE_ID"] = "price_new";
    f.sub.cancel_at_period_end = true;
    await event("customer.subscription.updated", f.sub, "cancelling");
    f.sub.cancel_at_period_end = false;
    f.sub.status = "past_due";
    f.sub.latest_invoice.status = "open";
    await event("invoice.payment_failed", { customer: f.customer.id, subscription: f.sub.id }, "past_due");
    f.sub.status = "active";
    f.sub.latest_invoice.status = "paid";
    f.item.current_period_start = f.item.current_period_end;
    f.item.current_period_end += 2592000;
    await event("invoice.payment_succeeded", { customer: f.customer.id, subscription: f.sub.id }, "active");
    check(Date.parse(f.user.subscription_start_date!) === f.item.current_period_start * 1000, "reset");
    await event("invoice.paid", { customer: f.customer.id, parent: { subscription_details: { subscription: f.sub.id } } }, "active");
    f.sub.status = "canceled";
    await event("customer.subscription.deleted", f.sub, "cancelled");
  }
});
