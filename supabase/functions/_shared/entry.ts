/**
 * The Deno entry point the three model-backed functions share. Auth is
 * withSupabase's: the handler only runs for a request carrying a valid user
 * JWT, so anonymous callers never reach Gemini or the quota.
 */
import { withSupabase } from "@supabase/server";
import { createAdminClient } from "@supabase/server/core";
import { createVisionModelFromEnv, type ModelPurpose, type VisionModel } from "./llm/index.ts";
import { consoleLogger } from "./log.ts";
import type { AuthedUser, ModelHandlerDeps } from "./model-handler.ts";
import { createPostgresQuota, parseDailyLimits, type RpcCall } from "./quota.ts";

type Handler = (request: Request, user: AuthedUser) => Promise<Response>;

export function serveModelFunction(
  create: (deps: ModelHandlerDeps) => Handler,
  purpose: ModelPurpose,
  makeModel?: () => VisionModel,
): { fetch: (request: Request) => Promise<Response> } {
  let model: VisionModel | undefined;
  let rpc: RpcCall | undefined;

  const handle = create({
    // Resolved on first use, so a missing secret is a clean 500, not a boot crash.
    model: () => (model ??= makeModel ? makeModel() : createVisionModelFromEnv(Deno.env, purpose)),
    log: consoleLogger,
    quota: createPostgresQuota({
      // The service role is the only one allowed to count calls.
      rpc: () => {
        if (!rpc) {
          const admin = createAdminClient();
          rpc = (fn, args) => admin.rpc(fn, args);
        }
        return rpc;
      },
      limits: () => parseDailyLimits(Deno.env),
    }),
  });

  return {
    // The website calls these from the browser, so CORS is on. Callers prove
    // who they are with a bearer token, never a cookie, so another site can't
    // call them on someone's behalf.
    fetch: withSupabase({ auth: "user", cors: "default" }, async (request, ctx) => {
      const claims = ctx.userClaims;
      if (!claims) {
        return Response.json({ error: { code: "unauthorized", message: "Sign in first." } }, {
          status: 401,
        });
      }
      return await handle(request, { id: claims.id, email: claims.email });
    }),
  };
}
