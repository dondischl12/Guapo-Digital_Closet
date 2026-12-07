/** Reading a structured-output answer: the text should be one JSON value, but isn't always. */

export type JsonParseResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string };

/** Parses model text as JSON, or says why it isn't, in words fit for a corrective retry. */
export function parseModelJson(text: string): JsonParseResult {
  try {
    return { ok: true, value: JSON.parse(stripCodeFence(text)) };
  } catch (error) {
    return { ok: false, reason: `Output was not valid JSON (${(error as Error).message}).` };
  }
}

/** Models occasionally wrap JSON in ```json fences even in JSON mode. */
function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced?.[1] ?? trimmed;
}
