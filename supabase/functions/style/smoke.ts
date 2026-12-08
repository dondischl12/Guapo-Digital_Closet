/**
 * Manual smoke test against the real Gemini API: the same handler as the
 * deployed function (validation, prompt, schema, rules, retries), minus auth.
 *
 *   cd supabase/functions
 *   deno task smoke:style                       # outfits from the sample closet
 *   deno task smoke:style request.json          # your own request body
 *   deno task smoke:style --inspo photo.jpg     # inspo against the sample closet
 *
 * Reads GEMINI_API_KEY (and the optional GEMINI_STYLE_MODEL /
 * GEMINI_STYLE_THINKING_LEVEL) from supabase/functions/.env.
 */
import { encodeBase64 } from "@std/encoding/base64";
import { createVisionModelFromEnv } from "../_shared/llm/index.ts";
import { consoleLogger } from "../_shared/log.ts";
import { CANDIDATES } from "../_shared/testing/fixtures.ts";
import { MemoryQuota } from "../_shared/testing/quota.ts";
import { createStyleHandler } from "./handler.ts";

const SAMPLE = {
  mode: "outfits",
  count: 3,
  context: {
    occasion: "date",
    request: "old money but not try-hard",
    formality: { min: 2, max: 4 },
    comfort: false,
    rediscover: true,
    pinned: null,
    weather: {
      summary: "6–11°C, rain likely from 3 pm",
      low_c: 6,
      high_c: 11,
      wet: true,
      windy: false,
    },
  },
  profile: { height_cm: 183, notes: ["Long torso"] },
  candidates: CANDIDATES,
  image: null,
};

function mimeType(path: string): string {
  const lower = path.toLowerCase();
  return lower.endsWith(".png")
    ? "image/png"
    : lower.endsWith(".webp")
    ? "image/webp"
    : "image/jpeg";
}

const [first, second] = Deno.args;
let payload: unknown = SAMPLE;
if (first === "--inspo" && second) {
  const data = encodeBase64(await Deno.readFile(second));
  payload = { ...SAMPLE, mode: "inspo", image: { mime_type: mimeType(second), data } };
} else if (first) {
  payload = JSON.parse(await Deno.readTextFile(first));
}

const user = { id: "smoke", email: "smoke@localhost" };
const handle = createStyleHandler({
  model: () => createVisionModelFromEnv(Deno.env, "styling"),
  log: consoleLogger,
  quota: new MemoryQuota(),
});
const response = await handle(
  new Request("http://localhost/style", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  }),
  user,
);

// deno-lint-ignore no-console
console.log(response.status, JSON.stringify(await response.json(), null, 2));
Deno.exit(response.ok ? 0 : 1);
