/**
 * tag-item: image in, validated garment tags out.
 *
 *   POST /functions/v1/tag-item
 *   { "image": { "mime_type": "image/jpeg", "data": "<base64>" } }
 *
 *   200 { "tags": ItemTags, "model": string, "attempts": number, "latency_ms": number }
 *   4xx/5xx { "error": { "code", "message" }, "request_id" }
 *
 * Retries included, it answers within DEADLINE_MS, before the app gives up.
 * The handler is a pure function of its dependencies so every branch is unit
 * tested without a network, a database or a real model.
 */
import { z } from "zod";
import { errorResponse, json } from "../_shared/http.ts";
import { type ItemTags, itemTagsJsonSchema, parseTags } from "../_shared/item-tags.ts";
import { type Logger } from "../_shared/log.ts";
import { ModelError, type VisionModel } from "../_shared/llm/index.ts";
import { buildRetryPrompt, buildSystemPrompt, USER_PROMPT } from "./prompt.ts";

/** The app sends a ~768px JPEG (~100 KB). 4 MB of base64 is a generous ceiling. */
export const MAX_IMAGE_BASE64_CHARS = 4 * 1024 * 1024;
const MAX_BODY_BYTES = MAX_IMAGE_BASE64_CHARS + 4 * 1024;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export const TagItemRequestSchema = z
  .object({
    image: z
      .object({
        mime_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
        data: z
          .string()
          .min(100, "image.data is too small to be an image")
          .max(MAX_IMAGE_BASE64_CHARS, "image.data is larger than 4 MB of base64")
          .regex(BASE64, "image.data must be plain base64 without a data: prefix"),
      })
      .strict(),
  })
  .strict();

export interface AuthedUser {
  readonly id: string;
  readonly email?: string;
}

export interface TagItemDeps {
  /** Resolved lazily so a missing secret is a clean 500, not a boot crash. */
  readonly model: () => VisionModel;
  readonly log: Logger;
  /** Lowercased emails allowed to spend LLM quota. Empty refuses everyone (fails closed). */
  readonly allowedEmails: ReadonlySet<string>;
  /** Milliseconds, for latency and the deadline. Tests inject a fake clock. */
  readonly now?: () => number;
  /** Backoff before retrying a transient provider failure. Tests pass 0. */
  readonly retryDelayMs?: number;
  /** Budget for the whole request, from arrival to answer. Default DEADLINE_MS. */
  readonly deadlineMs?: number;
  /** A model call (first or retry) isn't started with less budget left. Default MIN_ATTEMPT_MS. */
  readonly minAttemptMs?: number;
}

export interface TagItemSuccess {
  readonly tags: ItemTags;
  readonly model: string;
  readonly attempts: number;
  readonly latency_ms: number;
}

/** At most one corrective retry for bad output, plus one retry for a transient outage. */
const MAX_ATTEMPTS = 3;

/**
 * The app stops waiting at 45 s (SupabaseService.tag), so answer before that:
 * every model call shares this budget, and the request's signal, so nothing
 * keeps spending quota for a client that has gone.
 */
export const DEADLINE_MS = 40_000;
/** Too little time for a useful Gemini call; give the last answer instead. */
export const MIN_ATTEMPT_MS = 10_000;

/** What to answer if no further attempt is made. */
type Failure = ModelError | { readonly invalidOutput: string };

export function createTagItemHandler(
  deps: TagItemDeps,
): (request: Request, user: AuthedUser) => Promise<Response> {
  const now = deps.now ?? (() => performance.now());
  const deadlineMs = deps.deadlineMs ?? DEADLINE_MS;
  const minAttemptMs = deps.minAttemptMs ?? MIN_ATTEMPT_MS;
  const system = buildSystemPrompt();
  const jsonSchema = itemTagsJsonSchema();

  return async (request, user) => {
    const requestId = crypto.randomUUID();
    const started = now();

    if (request.method !== "POST") {
      return errorResponse(405, "method_not_allowed", "Use POST.", requestId, { allow: "POST" });
    }
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      return errorResponse(415, "unsupported_media_type", "Send application/json.", requestId);
    }
    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (declaredLength > MAX_BODY_BYTES) {
      return errorResponse(413, "payload_too_large", "Image is too large; send ≤ 3 MB.", requestId);
    }

    if (deps.allowedEmails.size === 0) {
      // Fail closed: a forgotten secret must not open the Gemini quota to every sign-up.
      deps.log.error("tag_item.allowlist_empty", { request_id: requestId, user_id: user.id });
      return errorResponse(
        500,
        "allowlist_empty",
        "Tagging is off until your email is added to the server's ALLOWED_EMAILS.",
        requestId,
      );
    }
    if (!deps.allowedEmails.has((user.email ?? "").toLowerCase())) {
      deps.log.warn("tag_item.forbidden", { request_id: requestId, user_id: user.id });
      return errorResponse(403, "forbidden", "This account may not use tagging.", requestId);
    }

    let raw: string;
    try {
      raw = await request.text();
    } catch {
      return errorResponse(400, "invalid_request", "Could not read the request body.", requestId);
    }
    if (raw.length > MAX_BODY_BYTES) {
      return errorResponse(413, "payload_too_large", "Image is too large; send ≤ 3 MB.", requestId);
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return errorResponse(400, "invalid_request", "Body is not valid JSON.", requestId);
    }
    const parsed = TagItemRequestSchema.safeParse(body);
    if (!parsed.success) {
      const message = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "(body)"}: ${issue.message}`)
        .join("; ");
      return errorResponse(400, "invalid_request", message, requestId);
    }

    let model: VisionModel;
    try {
      model = deps.model();
    } catch (error) {
      deps.log.error("tag_item.misconfigured", {
        request_id: requestId,
        message: (error as Error).message,
      });
      return errorResponse(500, "server_misconfigured", "Tagging is not configured.", requestId);
    }

    const image = { mimeType: parsed.data.image.mime_type, base64: parsed.data.image.data };
    let prompt = USER_PROMPT;
    let transientRetryUsed = false;
    let failure: Failure = new ModelError("timeout", "No time left for a model call.");

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (request.signal.aborted) return clientGone(deps.log, requestId, attempt);

      const remainingMs = deadlineMs - (now() - started);
      if (remainingMs < minAttemptMs) {
        deps.log.warn("tag_item.out_of_time", {
          request_id: requestId,
          attempt,
          remaining_ms: Math.round(remainingMs),
        });
        break;
      }
      // Ends the call when the app goes away or the request's budget runs out.
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(remainingMs)]);

      try {
        const result = await model.generateStructured({
          system,
          prompt,
          image,
          jsonSchema,
          signal,
        });
        const outcome = parseTags(result.text);

        if (outcome.ok) {
          const latency = Math.round(now() - started);
          deps.log.info("tag_item.ok", {
            request_id: requestId,
            user_id: user.id,
            model: result.model,
            attempts: attempt,
            latency_ms: latency,
            input_tokens: result.usage?.inputTokens,
            output_tokens: result.usage?.outputTokens,
          });
          const payload: TagItemSuccess = {
            tags: outcome.tags,
            model: result.model,
            attempts: attempt,
            latency_ms: latency,
          };
          return json(payload, { status: 200, requestId });
        }

        failure = { invalidOutput: outcome.reason };
        deps.log.warn("tag_item.invalid_output", {
          request_id: requestId,
          attempt,
          reason: outcome.reason.slice(0, 300),
        });
        if (prompt !== USER_PROMPT) break; // already used the corrective retry
        prompt = buildRetryPrompt(outcome.reason);
      } catch (error) {
        // Whatever the provider made of it, a client that has gone gets no retry.
        if (request.signal.aborted) return clientGone(deps.log, requestId, attempt);

        if (!(error instanceof ModelError)) {
          deps.log.error("tag_item.crash", { request_id: requestId, message: String(error) });
          return errorResponse(500, "internal", "Tagging failed unexpectedly.", requestId);
        }

        deps.log.warn("tag_item.model_error", {
          request_id: requestId,
          attempt,
          kind: error.kind,
          status: error.status,
          message: error.message.slice(0, 300),
        });

        failure = error;
        if (!error.retryable || transientRetryUsed) break;
        transientRetryUsed = true;
        if (deps.retryDelayMs !== 0) {
          await new Promise((resolve) => setTimeout(resolve, deps.retryDelayMs ?? 600));
        }
      }
    }

    if (failure instanceof ModelError) return modelErrorResponse(failure, requestId);
    deps.log.error("tag_item.gave_up", {
      request_id: requestId,
      reason: failure.invalidOutput.slice(0, 300),
    });
    return errorResponse(
      502,
      "invalid_model_output",
      "The tagger's answer was unusable. Try again, or fill the tags in by hand.",
      requestId,
    );
  };
}

/** The app stopped waiting. Nobody reads this answer; it ends the work and the log says why. */
function clientGone(log: Logger, requestId: string, attempt: number): Response {
  log.info("tag_item.client_gone", { request_id: requestId, attempt });
  return errorResponse(499, "client_closed_request", "The request was cancelled.", requestId);
}

function modelErrorResponse(error: ModelError, requestId: string): Response {
  switch (error.kind) {
    case "rate_limited": {
      const retryAfter = error.retryAfterSeconds ?? 30;
      return errorResponse(
        429,
        "rate_limited",
        "The tagger's free quota is exhausted for now. Try again shortly.",
        requestId,
        { "retry-after": String(retryAfter) },
      );
    }
    case "timeout":
      return errorResponse(504, "model_timeout", "The tagger took too long. Try again.", requestId);
    case "cancelled":
      return errorResponse(499, "client_closed_request", "The request was cancelled.", requestId);
    case "unavailable":
      return errorResponse(
        503,
        "model_unavailable",
        "The tagger is unavailable. Try again.",
        requestId,
      );
    case "blocked":
      return errorResponse(422, "image_rejected", "The tagger refused this image.", requestId);
    case "misconfigured":
      return errorResponse(500, "server_misconfigured", "Tagging is misconfigured.", requestId);
  }
}

/** ALLOWED_EMAILS, comma-separated, case-insensitive. Unset or empty gives an empty set. */
export function parseAllowedEmails(value: string | undefined): ReadonlySet<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  );
}
