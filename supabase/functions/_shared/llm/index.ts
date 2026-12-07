/**
 * The one place that decides which provider answers. Switch providers with the
 * LLM_PROVIDER secret; add a provider by adding a case here.
 */
import { GeminiVisionModel } from "./gemini.ts";
import type { VisionModel } from "./types.ts";

export * from "./types.ts";

/** Stable, free-tier, fast multimodal model. Override with GEMINI_MODEL. */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

type Env = Pick<typeof Deno.env, "get">;

export function createVisionModelFromEnv(env: Env = Deno.env): VisionModel {
  const provider = (env.get("LLM_PROVIDER") ?? "gemini").toLowerCase();

  switch (provider) {
    case "gemini": {
      const apiKey = env.get("GEMINI_API_KEY");
      if (!apiKey) {
        throw new Error(
          "GEMINI_API_KEY is not set. Local: add it to supabase/functions/.env. " +
            "Hosted: supabase secrets set GEMINI_API_KEY=...",
        );
      }
      return new GeminiVisionModel({
        apiKey,
        model: env.get("GEMINI_MODEL") || DEFAULT_GEMINI_MODEL,
        // Tagging is classification, not reasoning: keep thinking to a minimum.
        thinkingLevel: env.get("GEMINI_THINKING_LEVEL") ?? "minimal",
      });
    }
    default:
      throw new Error(`Unknown LLM_PROVIDER "${provider}". Supported: gemini.`);
  }
}
