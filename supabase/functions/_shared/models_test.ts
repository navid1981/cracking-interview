import {
  BYO_MODEL, DEFAULT_PRO_MODEL, FREE_MODEL, LEGACY_FREE_MODEL, MODEL_MAP,
  PRO_MODEL_IDS, PRO_ROUTING,
} from "./models.ts";

Deno.test("Pro choices map to distinct OpenRouter models and include the default", () => {
  const routes = PRO_MODEL_IDS.map(id => MODEL_MAP[id]);
  if (MODEL_MAP[DEFAULT_PRO_MODEL] !== "google/gemini-4-hydrogen" ||
      !PRO_MODEL_IDS.includes(DEFAULT_PRO_MODEL) || new Set(routes).size !== routes.length ||
      routes.some(route => !route?.includes("/")) || PRO_MODEL_IDS.includes(FREE_MODEL.id)) {
    throw new Error("Invalid Pro model catalog");
  }
  if (PRO_ROUTING.sort !== "latency" || !PRO_ROUTING.allow_fallbacks) {
    throw new Error("Pro requests should prioritize first token and allow provider fallback");
  }
});

Deno.test("v2 native Gemini, complimentary calls and v1 have separate model contracts", () => {
  if (BYO_MODEL.id !== "gemini-3.5-flash-lite" ||
      MODEL_MAP[FREE_MODEL.id] !== "google/gemini-3.5-flash-lite" ||
      LEGACY_FREE_MODEL.id !== "gemini-2.5-flash") {
    throw new Error("Unexpected free or BYO model");
  }
});
