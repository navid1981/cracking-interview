import { webhookHandler } from "../_shared/billingWebhook.ts";

Deno.serve(webhookHandler(false));
