// Entry point. Auth is handled by withSupabase: the handler only runs for a
// request carrying a valid user JWT, so anonymous callers never reach Gemini.
import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";
import { createVisionModelFromEnv, type VisionModel } from "../_shared/llm/index.ts";
import { consoleLogger } from "../_shared/log.ts";
import { parseAllowedEmails } from "../_shared/model-handler.ts";
import { createFitCheckHandler } from "./handler.ts";

let cachedModel: VisionModel | undefined;

const handle = createFitCheckHandler({
  model: () => (cachedModel ??= createVisionModelFromEnv(Deno.env, "styling")),
  log: consoleLogger,
  allowedEmails: parseAllowedEmails(Deno.env.get("ALLOWED_EMAILS")),
});

export default {
  // A native app is the only client, so CORS stays off.
  fetch: withSupabase({ auth: "user", cors: "disabled" }, async (request, ctx) => {
    const claims = ctx.userClaims;
    if (!claims) {
      return Response.json({ error: { code: "unauthorized", message: "Sign in first." } }, {
        status: 401,
      });
    }
    return await handle(request, { id: claims.id, email: claims.email });
  }),
};
