import "@supabase/functions-js/edge-runtime.d.ts";
import { serveModelFunction } from "../_shared/entry.ts";
import { createStudioHandler, studioModel } from "./handler.ts";

export default serveModelFunction(
  createStudioHandler,
  "tagging",
  () => studioModel(Deno.env.get("STUDIO_ACCOUNT_ID"), Deno.env.get("STUDIO_AI_TOKEN")),
);
