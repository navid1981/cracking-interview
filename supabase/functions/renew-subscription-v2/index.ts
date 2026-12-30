import { billingHandler } from "../_shared/billing.ts";

Deno.serve(billingHandler("renew", false));
