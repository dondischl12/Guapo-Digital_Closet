/**
 * Manual smoke test against the real Gemini API: same prompt, schema and
 * validation as the deployed function, minus auth.
 *
 *   cd supabase/functions
 *   deno task smoke ~/Desktop/some-garment.jpg
 *
 * Reads GEMINI_API_KEY (and optional GEMINI_MODEL / GEMINI_THINKING_LEVEL)
 * from supabase/functions/.env.
 */
import { encodeBase64 } from "@std/encoding/base64";
import { itemTagsJsonSchema, parseTags } from "../_shared/item-tags.ts";
import { createVisionModelFromEnv } from "../_shared/llm/index.ts";
import { buildSystemPrompt, USER_PROMPT } from "./prompt.ts";

const path = Deno.args[0];
if (!path) {
  // deno-lint-ignore no-console
  console.error("usage: deno task smoke <image.jpg|png|webp>");
  Deno.exit(64);
}

const lower = path.toLowerCase();
const mimeType = lower.endsWith(".png")
  ? "image/png"
  : lower.endsWith(".webp")
  ? "image/webp"
  : "image/jpeg";

const model = createVisionModelFromEnv();
const started = performance.now();
const result = await model.generateStructured({
  system: buildSystemPrompt(),
  prompt: USER_PROMPT,
  image: { mimeType, base64: encodeBase64(await Deno.readFile(path)) },
  jsonSchema: itemTagsJsonSchema(),
});
const outcome = parseTags(result.text);

// deno-lint-ignore no-console
console.log(JSON.stringify(
  {
    model: result.model,
    latency_ms: Math.round(performance.now() - started),
    usage: result.usage,
    valid: outcome.ok,
    ...(outcome.ok ? { tags: outcome.tags } : { reason: outcome.reason, raw: result.text }),
  },
  null,
  2,
));
Deno.exit(outcome.ok ? 0 : 1);
