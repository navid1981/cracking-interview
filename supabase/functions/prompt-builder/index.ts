/**
 * prompt-builder Edge Function ("Create with AI" for custom prompts)
 *
 * Actions (JSON, Bearer auth):
 * - messages_only: returns the builder messages for BYO-key users (no model call, session or charge)
 * - questions:     call A. Creates (or reuses an uncharged) session, asks the model for <=5 questions,
 *                  charges ONE request after the first usable result
 * - generate:      call B / repair. Needs a valid session, never charges
 *
 * Privacy: never logs or stores the goal, answers, messages or model output (counts/status only).
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { PRO_MODEL_IDS, MODEL_MAP, FREE_MODEL as FREE_MODEL_INFO, DEFAULT_PRO_MODEL } from "../_shared/models.ts";
import {
  FREE_LIFETIME_CALL_LIMIT as FREE_LIFETIME_LIMIT,
  PRO_MONTHLY_REQUEST_LIMIT as MONTHLY_REQUEST_LIMIT,
  PROMPT_BUILDER_SESSION_MINUTES,
} from "../_shared/limits.ts";
import {
  BUILDER_CAPABILITIES_VERSION,
  GENERATE_MAX_TOKENS,
  QUESTIONS_MAX_TOKENS,
  buildMessages,
  chargePlan,
  checkSessionForCall,
  decideSessionStart,
  extractJsonObject,
  parseQuestions,
  parseResult,
  validateAnswers,
  validateGoal,
  validateRepair,
} from "../_shared/promptBuilder.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const FREE_MODEL = FREE_MODEL_INFO.id;
// Model-call timeout. It MUST stay below the desktop client's whole-request timeout (80 s,
// PROMPT_BUILDER_TIMEOUT_SECS in src-tauri/src/prompt_builder.rs) so the server always answers, or
// errors WITH session_id/calls_used, before the client gives up and a "Try again" could charge twice.
const API_TIMEOUT_MS = 40000;

type ErrorCode =
  | "unauthorized" | "quota_exceeded" | "rate_limited" | "session_invalid" | "session_expired"
  | "call_cap" | "bad_model_output" | "provider_error" | "bad_request";

const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401, quota_exceeded: 429, rate_limited: 429, session_invalid: 404, session_expired: 410,
  call_cap: 429, bad_model_output: 502, provider_error: 502, bad_request: 400,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

function fail(code: ErrorCode, error: string, extra: Record<string, unknown> = {}): Response {
  return json({ error, code, ...extra }, STATUS[code]);
}

interface UserRow {
  id: string;
  subscription_status: string | null;
  lifetime_ai_calls: number;
  subscription_start_date?: string | null;
  subscription_end_date?: string | null;
}

// deno-lint-ignore no-explicit-any
type Supa = any;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return fail("unauthorized", "Missing authorization header");

    const supabase: Supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return fail("unauthorized", "Invalid or expired token");

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(await req.text());
    } catch {
      return fail("bad_request", "Invalid JSON body");
    }
    if (!body || typeof body !== "object") return fail("bad_request", "Invalid JSON body");

    const action = body.action;

    if (action === "messages_only") {
      const step = body.step;
      if (step !== "questions" && step !== "generate") return fail("bad_request", "Invalid step");
      const goal = validateGoal(body.goal);
      if (!goal.ok) return fail("bad_request", "Invalid goal");
      const answers = body.answers === undefined ? undefined : validateAnswers(body.answers);
      if (answers === null) return fail("bad_request", "Invalid answers");
      const repair = body.repair === undefined ? undefined : validateRepair(body.repair);
      if (repair === null) return fail("bad_request", "Invalid repair");
      const messages = buildMessages(step, { goal: goal.goal, answers, repair });
      return json({ messages, capabilities_version: BUILDER_CAPABILITIES_VERSION });
    }

    if (action !== "questions" && action !== "generate") return fail("bad_request", "Unknown action");

    const { data: existing } = await supabase
      .from("users")
      .select("id, subscription_status, lifetime_ai_calls, subscription_start_date, subscription_end_date")
      .eq("id", user.id)
      .single();
    let sub: UserRow | null = existing as UserRow | null;
    if (!sub) {
      const { error: insertError } = await supabase.from("users").insert({ id: user.id, email: user.email, lifetime_ai_calls: 0 });
      if (insertError) console.error("[prompt-builder] Failed to create user record:", insertError.message);
      sub = { id: user.id, subscription_status: null, lifetime_ai_calls: 0 };
    }
    const isPaid = sub.subscription_status === "active" || sub.subscription_status === "cancelling";

    // Model rules copied from ai-proxy: free -> FREE_MODEL, Pro -> a known Pro model else the default.
    let model = typeof body.model === "string" ? body.model : "";
    if (!isPaid) model = FREE_MODEL;
    else if (!PRO_MODEL_IDS.includes(model)) model = DEFAULT_PRO_MODEL;

    const goal = validateGoal(body.goal);
    if (!goal.ok) return fail("bad_request", "Invalid goal");

    return action === "questions"
      ? await handleQuestions(supabase, user.id, sub, isPaid, model, goal.goal, body.session_id)
      : await handleGenerate(supabase, user.id, model, goal.goal, body);
  } catch (error) {
    console.error("[prompt-builder] CRITICAL ERROR:", (error as Error).message);
    return fail("provider_error", "Server error");
  }
});

function isUuid(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

/** Quota check copied from ai-proxy (Pro: api_usage rows in the billing period; free: lifetime calls). */
async function checkQuota(supabase: Supa, userId: string, sub: UserRow, isPaid: boolean): Promise<boolean> {
  if (isPaid) {
    const periodStart = sub.subscription_start_date ? new Date(sub.subscription_start_date) : new Date("2020-01-01");
    const periodEnd = sub.subscription_end_date ? new Date(sub.subscription_end_date) : new Date("2099-12-31");
    const { count, error } = await supabase
      .from("api_usage")
      .select("*", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", periodStart.toISOString())
      .lt("created_at", periodEnd.toISOString());
    if (error) console.error("[prompt-builder] Failed to check usage:", error.message);
    return (count || 0) < MONTHLY_REQUEST_LIMIT;
  }
  return (sub.lifetime_ai_calls || 0) < FREE_LIFETIME_LIMIT;
}

async function callModel(
  model: string,
  messages: unknown[],
  maxTokens: number,
): Promise<{ ok: true; text: string } | { ok: false }> {
  const key = Deno.env.get("OPENROUTER_API_KEY");
  if (!key) {
    console.error("[prompt-builder] OpenRouter API key not configured");
    return { ok: false };
  }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://crackinginterview.org",
        "X-Title": "CrackingInterview",
      },
      body: JSON.stringify({
        model: MODEL_MAP[model] || model,
        messages,
        max_tokens: maxTokens,
        stream: false,
        provider: { sort: "throughput" },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.error("[prompt-builder] Provider status:", res.status); // status only, never the body
      return { ok: false };
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    return { ok: true, text: typeof text === "string" ? text : "" };
  } catch (e) {
    console.error("[prompt-builder] Provider call failed:", (e as Error).name);
    return { ok: false };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function handleQuestions(
  supabase: Supa,
  userId: string,
  sub: UserRow,
  isPaid: boolean,
  model: string,
  goal: string,
  sessionIdRaw: unknown,
): Promise<Response> {
  const now = new Date();
  let sessionId: string;
  let callsUsed: number;

  if (sessionIdRaw !== undefined && sessionIdRaw !== null) {
    // Retry of A inside an existing session: only allowed while it is still uncharged.
    if (!isUuid(sessionIdRaw)) return fail("session_invalid", "Unknown session");
    const { data: s } = await supabase
      .from("prompt_builder_sessions")
      .select("id, user_id, expires_at, calls_used, charged")
      .eq("id", sessionIdRaw)
      .maybeSingle();
    if (!s) return fail("session_invalid", "Unknown session");
    // 'questions' step: uncharged only, and a slot for `generate` must remain (max 2 A attempts).
    const check = checkSessionForCall(s, userId, now, "questions");
    if (!check.ok) return fail(check.code, sessionMessage(check.code), { session_id: s.id, calls_used: s.calls_used });
    // A retry still needs quota: it will be charged on its first usable result.
    if (!(await checkQuota(supabase, userId, sub, isPaid))) return fail("quota_exceeded", "Request quota exceeded");
    sessionId = s.id;
    callsUsed = s.calls_used + 1;
    // Conditional on the old count so parallel retries can't both take the same slot.
    const { data: updated, error } = await supabase
      .from("prompt_builder_sessions")
      .update({ calls_used: callsUsed })
      .eq("id", sessionId)
      .eq("calls_used", s.calls_used)
      .select("id");
    if (error || !updated || updated.length === 0) {
      if (error) console.error("[prompt-builder] Failed to update session:", error.message);
      return fail("call_cap", "Another request is in progress for this session", { session_id: s.id, calls_used: s.calls_used });
    }
  } else {
    const quotaOk = await checkQuota(supabase, userId, sub, isPaid);
    const since = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
    const { count, error: countError } = await supabase
      .from("prompt_builder_sessions")
      .select("*", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", since);
    if (countError) console.error("[prompt-builder] Failed to count sessions:", countError.message);
    const decision = decideSessionStart(count || 0, { allowed: quotaOk });
    if (!decision.ok) {
      return fail(decision.code, decision.code === "rate_limited" ? "Too many Create with AI sessions. Try again later." : "Request quota exceeded");
    }
    const expires = new Date(now.getTime() + PROMPT_BUILDER_SESSION_MINUTES * 60 * 1000);
    const { data: created, error: insertError } = await supabase
      .from("prompt_builder_sessions")
      .insert({ user_id: userId, expires_at: expires.toISOString(), calls_used: 1 })
      .select("id")
      .single();
    if (insertError || !created) {
      console.error("[prompt-builder] Failed to create session:", insertError?.message);
      return fail("provider_error", "Server error");
    }
    sessionId = created.id;
    callsUsed = 1;
  }

  const result = await callModel(model, buildMessages("questions", { goal }), QUESTIONS_MAX_TOKENS);
  if (!result.ok) return fail("provider_error", "AI provider error", { session_id: sessionId, calls_used: callsUsed });

  const questions = parseQuestions(extractJsonObject(result.text));
  if (questions.length === 0) {
    console.log("[prompt-builder] questions: unusable output, not charged");
    return fail("bad_model_output", "The AI did not return usable questions", { session_id: sessionId, calls_used: callsUsed });
  }

  // Usable: claim the charge ATOMICALLY first (only the claimant that flips charged false -> true
  // pays), so overlapping retries can never both be charged. An unusable result never reaches here.
  const { data: claimed, error: claimError } = await supabase
    .from("prompt_builder_sessions")
    .update({ charged: true })
    .eq("id", sessionId)
    .eq("charged", false)
    .select("id");
  if (claimError) console.error("[prompt-builder] Failed to claim charge:", claimError.message);
  const alreadyCharged = !!claimError || !claimed || claimed.length === 0;
  const plan = chargePlan(isPaid, sub.lifetime_ai_calls || 0, alreadyCharged, true);
  if (plan.insertUsageRow) {
    const { error } = await supabase.from("api_usage").insert({
      user_id: userId,
      ai_model: `prompt_builder:${model}`,
      tokens_used: 0,
      request_count: 1,
    });
    if (error) console.error("[prompt-builder] Failed to log usage:", error.message);
  }
  if (plan.incrementLifetimeTo !== null) {
    const { error } = await supabase.from("users").update({ lifetime_ai_calls: plan.incrementLifetimeTo }).eq("id", userId);
    if (error) console.error("[prompt-builder] Failed to update lifetime calls:", error.message);
  }

  const usage = isPaid
    ? { requests_limit: MONTHLY_REQUEST_LIMIT, is_paid: true }
    : { requests_used: plan.incrementLifetimeTo ?? sub.lifetime_ai_calls, requests_limit: FREE_LIFETIME_LIMIT, is_paid: false };
  console.log(`[prompt-builder] questions ok: count=${questions.length} calls_used=${callsUsed}`);
  return json({ session_id: sessionId, calls_used: callsUsed, questions, usage });
}

async function handleGenerate(
  supabase: Supa,
  userId: string,
  model: string,
  goal: string,
  body: Record<string, unknown>,
): Promise<Response> {
  if (!isUuid(body.session_id)) return fail("session_invalid", "Unknown session");
  const answers = validateAnswers(body.answers);
  if (!answers) return fail("bad_request", "Invalid answers");
  const repair = body.repair === undefined ? undefined : validateRepair(body.repair);
  if (repair === null) return fail("bad_request", "Invalid repair");

  const { data: s } = await supabase
    .from("prompt_builder_sessions")
    .select("id, user_id, expires_at, calls_used, charged")
    .eq("id", body.session_id)
    .maybeSingle();
  if (!s) return fail("session_invalid", "Unknown session");
  const check = checkSessionForCall(s, userId, new Date());
  if (!check.ok) {
    return fail(check.code, sessionMessage(check.code), check.code === "call_cap" ? { session_id: s.id, calls_used: s.calls_used } : {});
  }
  // Generate is only valid after questions were produced (and charged) in this session.
  if (!s.charged) return fail("session_invalid", "Questions were not created for this session", { session_id: s.id, calls_used: s.calls_used });

  const callsUsed = s.calls_used + 1;
  // Conditional update on the old count so two parallel calls can't both use the last slot.
  const { data: updated, error } = await supabase
    .from("prompt_builder_sessions")
    .update({ calls_used: callsUsed })
    .eq("id", s.id)
    .eq("calls_used", s.calls_used)
    .select("id");
  if (error || !updated || updated.length === 0) {
    if (error) console.error("[prompt-builder] Failed to update session:", error.message);
    return fail("call_cap", "Another request is in progress for this session", { session_id: s.id, calls_used: s.calls_used });
  }

  const messages = buildMessages("generate", { goal, answers, repair });
  const result = await callModel(model, messages, GENERATE_MAX_TOKENS);
  if (!result.ok) return fail("provider_error", "AI provider error", { session_id: s.id, calls_used: callsUsed });

  const parsed = parseResult(extractJsonObject(result.text));
  if (!parsed) {
    console.log("[prompt-builder] generate: unusable output");
    return fail("bad_model_output", "The AI did not return a usable prompt", { session_id: s.id, calls_used: callsUsed });
  }
  console.log(`[prompt-builder] generate ok: calls_used=${callsUsed}`);
  return json({ calls_used: callsUsed, result: parsed });
}

function sessionMessage(code: "session_invalid" | "session_expired" | "call_cap"): string {
  if (code === "session_expired") return "This Create with AI session expired. Start again.";
  if (code === "call_cap") return "This session reached its call limit.";
  return "Unknown session";
}
