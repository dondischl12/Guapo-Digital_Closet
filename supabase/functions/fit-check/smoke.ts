/**
 * Manual smoke test against the real Gemini API: the same handler as the
 * deployed function (validation, prompt, schema, retries), minus auth.
 *
 *   cd supabase/functions
 *   deno task smoke:fit-check mirror.jpg                # nothing listed as worn
 *   deno task smoke:fit-check mirror.jpg pieces.json    # a JSON array of candidates
 *
 * Reads GEMINI_API_KEY (and the optional GEMINI_STYLE_MODEL /
 * GEMINI_STYLE_THINKING_LEVEL) from supabase/functions/.env.
 */
import { encodeBase64 } from "@std/encoding/base64";
import { createVisionModelFromEnv } from "../_shared/llm/index.ts";
import { consoleLogger } from "../_shared/log.ts";
import { MemoryQuota } from "../_shared/testing/quota.ts";
import { createFitCheckHandler } from "./handler.ts";

const [photo, piecesPath] = Deno.args;
if (!photo) {
  // deno-lint-ignore no-console
  console.error("usage: deno task smoke:fit-check <photo.jpg|png|webp> [pieces.json]");
  Deno.exit(64);
}

const lower = photo.toLowerCase();
const mimeType = lower.endsWith(".png")
  ? "image/png"
  : lower.endsWith(".webp")
  ? "image/webp"
  : "image/jpeg";

const payload = {
  image: { mime_type: mimeType, data: encodeBase64(await Deno.readFile(photo)) },
  pieces: piecesPath ? JSON.parse(await Deno.readTextFile(piecesPath)) : [],
  profile: { height_cm: null, notes: [] },
  occasion: null,
};

const user = { id: "smoke", email: "smoke@localhost" };
const handle = createFitCheckHandler({
  model: () => createVisionModelFromEnv(Deno.env, "styling"),
  log: consoleLogger,
  quota: new MemoryQuota(),
});
const response = await handle(
  new Request("http://localhost/fit-check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  }),
  user,
);

// deno-lint-ignore no-console
console.log(response.status, JSON.stringify(await response.json(), null, 2));
Deno.exit(response.ok ? 0 : 1);
