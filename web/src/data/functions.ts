import type { SupabaseClient } from "@supabase/supabase-js";
import type { BackendConfig } from "./config";
import { BackendError, fromNetworkError, isCancellation } from "./errors";

/** The functions answer within 40 s; the site waits a little longer, like the app. */
export const FUNCTION_TIMEOUT_MS = 45_000;

const TIMEOUT_SUBJECT = {
  studio: "Studio",
  "tag-item": "Reading the photo",
  style: "The stylist",
  "fit-check": "The mirror check",
} as const;

/**
 * POSTs JSON to an Edge Function with the signed-in user's token. Failures
 * come back in the functions' envelope, {"error": {"code", "message"}}, and
 * become an edgeFunction failure whose message is written for people.
 */
export async function callFunction(
  client: SupabaseClient,
  config: BackendConfig,
  name: "studio" | "tag-item" | "style" | "fit-check",
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new BackendError({ kind: "notSignedIn" });

  const timeout = AbortSignal.timeout(FUNCTION_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${config.url}/functions/v1/${name}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        apikey: config.publishableKey,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    if (isCancellation(error) && timeout.aborted && !signal?.aborted) {
      throw new BackendError({
        kind: "edgeFunction",
        status: 504,
        code: "client_timeout",
        message: `${TIMEOUT_SUBJECT[name]} took too long. Try again.`,
      });
    }
    throw fromNetworkError(error);
  }

  const text = await response.text();
  const json = parseJson(text);
  if (response.ok) return json;

  if (response.status === 401) throw new BackendError({ kind: "notSignedIn" });
  const envelope = json as { error?: { code?: unknown; message?: unknown } } | null;
  const code = envelope?.error?.code;
  const message = envelope?.error?.message;
  if (typeof code === "string" && typeof message === "string") {
    throw new BackendError({ kind: "edgeFunction", status: response.status, code, message });
  }
  throw new BackendError({ kind: "server", detail: `${name} returned ${response.status}` });
}

function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
