/**
 * The one place that decides which provider answers. Switch providers with the
 * LLM_PROVIDER secret; add a provider by adding a case here.
 */
import { GeminiVisionModel } from "./gemini.ts";
import type { VisionModel } from "./types.ts";

export * from "./types.ts";

/** Stable, free-tier, fast multimodal model. Override with GEMINI_MODEL. */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

/**
 * What the model is for. Tagging is classification; styling (style,
 * fit-check) weighs proportion, fit notes and weather against each other, so
 * it thinks a little and may use its own model.
 */
export type ModelPurpose = "tagging" | "styling";

/**
 * Thinking levels per purpose. "low" is accepted by every Gemini 3.x Flash
 * and Flash-Lite model, while "minimal" isn't by all of them, so a stronger
 * GEMINI_STYLE_MODEL works without also setting GEMINI_STYLE_THINKING_LEVEL.
 */
const DEFAULT_THINKING_LEVEL: Record<ModelPurpose, string> = {
  // Tagging is classification, not reasoning: keep thinking to a minimum.
  tagging: "minimal",
  styling: "low",
};

type Env = Pick<typeof Deno.env, "get">;

export function createVisionModelFromEnv(
  env: Env = Deno.env,
  purpose: ModelPurpose = "tagging",
): VisionModel {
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
      const styling = purpose === "styling";
      return new GeminiVisionModel({
        apiKey,
        model: (styling && env.get("GEMINI_STYLE_MODEL")) || env.get("GEMINI_MODEL") ||
          DEFAULT_GEMINI_MODEL,
        thinkingLevel: env.get(styling ? "GEMINI_STYLE_THINKING_LEVEL" : "GEMINI_THINKING_LEVEL") ??
          DEFAULT_THINKING_LEVEL[purpose],
      });
    }
    default:
      throw new Error(`Unknown LLM_PROVIDER "${provider}". Supported: gemini.`);
  }
}
