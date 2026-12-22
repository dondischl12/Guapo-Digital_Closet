/**
 * The shell every model-backed Edge Function shares: request guards, the
 * daily allowances, one deadline for every model call, the retry policy,
 * structured logs and error bodies. A function supplies its request schema,
 * what to ask the model, how to read the answer, and how to answer the app.
 *
 * The handler is a pure function of its dependencies so every branch is unit
 * tested without a network, a database or a real model.
 */
import { z } from "zod";
import { type ErrorCode, errorResponse } from "./http.ts";
import type { LogFields, Logger } from "./log.ts";
import { type ImageInput, ModelError, type ModelErrorKind, type VisionModel } from "./llm/index.ts";
import { describeReset, type Quota, type QuotaFeature, secondsUntilReset } from "./quota.ts";

/**
 * Tagging sends a ~768 px JPEG (~100 KB); inspo and mirror photos are at most
 * 1600 px (a few hundred KB). 4 MB of base64 is a generous ceiling for both.
 */
export const MAX_IMAGE_BASE64_CHARS = 4 * 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export const ImageSchema = z
  .object({
    mime_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
    data: z
      .string()
      .min(100, "image.data is too small to be an image")
      .max(MAX_IMAGE_BASE64_CHARS, "image.data is larger than 4 MB of base64")
      .regex(BASE64, "image.data must be plain base64 without a data: prefix"),
  })
  .strict();

export type WireImage = z.infer<typeof ImageSchema>;

export function toImageInput(image: WireImage): ImageInput {
  return { mimeType: image.mime_type, base64: image.data };
}

export interface AuthedUser {
  readonly id: string;
  readonly email?: string;
}

export interface ModelHandlerDeps {
  /** Resolved lazily so a missing secret is a clean 500, not a boot crash. */
  readonly model: () => VisionModel;
  readonly log: Logger;
  /** Today's allowances: every call that reaches the model is counted first. */
  readonly quota: Quota;
  /** Milliseconds, for latency and the deadline. Tests inject a fake clock. */
  readonly now?: () => number;
  /** Wall-clock time, for when the allowances reset. Tests inject a fixed date. */
  readonly today?: () => Date;
  /** Backoff before retrying a transient provider failure. Tests pass 0. */
  readonly retryDelayMs?: number;
  /** Budget for the whole request, from arrival to answer. Default DEADLINE_MS. */
  readonly deadlineMs?: number;
  /** A model call (first or retry) isn't started with less budget left. Default MIN_ATTEMPT_MS. */
  readonly minAttemptMs?: number;
}

/**
 * The app stops waiting at 45 s, so answer before that: every model call
 * shares this budget, and the request's signal, so nothing keeps spending
 * quota for a client that has gone.
 */
export const DEADLINE_MS = 40_000;
/** Too little time for a useful Gemini call; give the last answer instead. */
export const MIN_ATTEMPT_MS = 10_000;

/** At most one corrective retry for bad output, plus one retry for a transient outage. */
const MAX_ATTEMPTS = 3;
const MAX_LISTED_ISSUES = 10;

/** A model answer read into the function's own type, or why it's unusable. */
export type Outcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string };

/** How one function names itself in error bodies and log events. */
export interface Voice {
  /** Log event prefix: "tag_item". */
  readonly event: string;
  /** The feature, capitalized as a sentence starts: "Tagging", "The fit check". */
  readonly feature: string;
  /** Who answers, capitalized: "The tagger". */
  readonly agent: string;
  /** 413 message. */
  readonly tooLarge: string;
  /** 502 message, once the corrective retry has failed too. */
  readonly unusable: string;
  /** Which daily allowance a call uses, and what it counts: "AI tags". */
  readonly allowance: {
    readonly feature: QuotaFeature;
    readonly noun: string;
    /** What still works once the allowance is used up, as a sentence. */
    readonly meanwhile?: string;
  };
}

/**
 * A call the model service itself failed doesn't count against the allowance.
 * Every other outcome does: the model did the work, even when its answer was
 * unusable, its time ran out or it refused the photo.
 */
const UNCOUNTED_FAILURES: ReadonlySet<ModelErrorKind> = new Set([
  "rate_limited",
  "unavailable",
  "misconfigured",
]);

/** One request's model call, planned from its validated body. */
export interface ModelCall<T> {
  readonly system: string;
  readonly prompt: string;
  readonly image?: ImageInput;
  readonly jsonSchema: Record<string, unknown>;
  readonly maxOutputTokens?: number;
  /** Reads the model's text. Not ok means "ask once more, with this reason". */
  readonly parse: (text: string) => Outcome<T>;
  readonly retryPrompt: (reason: string) => string;
  readonly singleAttempt?: boolean;
  /** How a provider refusal reads. Default: 422 image_rejected. */
  readonly refusal?: { readonly code: ErrorCode; readonly message: string };
}

export interface AnswerMeta {
  readonly model: string;
  readonly attempts: number;
  readonly latency_ms: number;
}

export interface ModelHandlerSpec<Body, T> {
  readonly voice: Voice;
  readonly schema: z.ZodType<Body>;
  /** Ceiling for the raw body, checked against content-length and again after reading. */
  readonly maxBodyBytes: number;
  readonly plan: (body: Body) => ModelCall<T>;
  readonly respond: (value: T, meta: AnswerMeta, requestId: string) => Response;
  /** Extra, non-sensitive fields for the success log line. */
  readonly logFields?: (value: T) => LogFields;
}

/** What to answer if no further attempt is made. */
type Failure = ModelError | { readonly invalidOutput: string };

export function createModelHandler<Body, T>(
  deps: ModelHandlerDeps,
  spec: ModelHandlerSpec<Body, T>,
): (request: Request, user: AuthedUser) => Promise<Response> {
  const now = deps.now ?? (() => performance.now());
  const deadlineMs = deps.deadlineMs ?? DEADLINE_MS;
  const minAttemptMs = deps.minAttemptMs ?? MIN_ATTEMPT_MS;
  const { voice } = spec;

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
    if (declaredLength > spec.maxBodyBytes) {
      return errorResponse(413, "payload_too_large", voice.tooLarge, requestId);
    }

    let raw: string;
    try {
      raw = await request.text();
    } catch {
      return errorResponse(400, "invalid_request", "Could not read the request body.", requestId);
    }
    if (raw.length > spec.maxBodyBytes) {
      return errorResponse(413, "payload_too_large", voice.tooLarge, requestId);
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return errorResponse(400, "invalid_request", "Body is not valid JSON.", requestId);
    }
    const parsed = spec.schema.safeParse(body);
    if (!parsed.success) {
      // 200 candidates can fail the same way 200 times; the first few say enough.
      const { issues } = parsed.error;
      const message = issues
        .slice(0, MAX_LISTED_ISSUES)
        .map((issue) => `${issue.path.join(".") || "(body)"}: ${issue.message}`)
        .join("; ") +
        (issues.length > MAX_LISTED_ISSUES
          ? `; and ${issues.length - MAX_LISTED_ISSUES} more`
          : "");
      return errorResponse(400, "invalid_request", message, requestId);
    }

    let model: VisionModel;
    try {
      model = deps.model();
    } catch (error) {
      deps.log.error(`${voice.event}.misconfigured`, {
        request_id: requestId,
        message: (error as Error).message,
      });
      return errorResponse(
        500,
        "server_misconfigured",
        `${voice.feature} is not configured.`,
        requestId,
      );
    }

    let call: ModelCall<T>;
    try {
      call = spec.plan(parsed.data);
    } catch (error) {
      // A bug, not a bad request: answer in the usual envelope rather than the runtime's 500.
      deps.log.error(`${voice.event}.crash`, { request_id: requestId, message: String(error) });
      return errorResponse(500, "internal", `${voice.feature} failed unexpectedly.`, requestId);
    }

    // Counted only now, so a malformed request never uses the allowance.
    const { allowance } = voice;
    let reservedDay: string;
    try {
      const reservation = await deps.quota.reserve(user.id, allowance.feature);
      if (!reservation.ok) {
        deps.log.info(`${voice.event}.daily_limit`, {
          request_id: requestId,
          user_id: user.id,
          scope: reservation.scope,
          limit: reservation.limit,
        });
        return dailyLimitResponse(reservation, voice, deps.today?.() ?? new Date(), requestId);
      }
      reservedDay = reservation.day;
    } catch (error) {
      // Fails closed: without a count, the free quota would be open to anyone.
      deps.log.error(`${voice.event}.quota_error`, {
        request_id: requestId,
        message: String(error).slice(0, 300),
      });
      return errorResponse(
        503,
        "quota_unavailable",
        `${voice.feature} is unavailable right now. Try again shortly.`,
        requestId,
      );
    }

    let prompt = call.prompt;
    let correctiveRetryUsed = false;
    let transientRetryUsed = false;
    let failure: Failure = new ModelError("timeout", "No time left for a model call.");

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (request.signal.aborted) return clientGone(deps.log, voice, requestId, attempt);

      const remainingMs = deadlineMs - (now() - started);
      if (remainingMs < minAttemptMs) {
        deps.log.warn(`${voice.event}.out_of_time`, {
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
          system: call.system,
          prompt,
          ...(call.image ? { image: call.image } : {}),
          jsonSchema: call.jsonSchema,
          ...(call.maxOutputTokens ? { maxOutputTokens: call.maxOutputTokens } : {}),
          signal,
        });
        const outcome = call.parse(result.text);

        if (outcome.ok) {
          const latency = Math.round(now() - started);
          deps.log.info(`${voice.event}.ok`, {
            request_id: requestId,
            user_id: user.id,
            model: result.model,
            attempts: attempt,
            latency_ms: latency,
            input_tokens: result.usage?.inputTokens,
            output_tokens: result.usage?.outputTokens,
            ...spec.logFields?.(outcome.value),
          });
          return spec.respond(
            outcome.value,
            { model: result.model, attempts: attempt, latency_ms: latency },
            requestId,
          );
        }

        failure = { invalidOutput: outcome.reason };
        deps.log.warn(`${voice.event}.invalid_output`, {
          request_id: requestId,
          attempt,
          reason: outcome.reason.slice(0, 300),
        });
        if (call.singleAttempt || correctiveRetryUsed) break;
        correctiveRetryUsed = true;
        prompt = call.retryPrompt(outcome.reason);
      } catch (error) {
        // Whatever the provider made of it, a client that has gone gets no retry.
        if (request.signal.aborted) return clientGone(deps.log, voice, requestId, attempt);

        if (!(error instanceof ModelError)) {
          deps.log.error(`${voice.event}.crash`, { request_id: requestId, message: String(error) });
          return errorResponse(500, "internal", `${voice.feature} failed unexpectedly.`, requestId);
        }

        deps.log.warn(`${voice.event}.model_error`, {
          request_id: requestId,
          attempt,
          kind: error.kind,
          status: error.status,
          message: error.message.slice(0, 300),
        });

        failure = error;
        if (call.singleAttempt || !error.retryable || transientRetryUsed) break;
        transientRetryUsed = true;
        if (deps.retryDelayMs !== 0) {
          await new Promise((resolve) => setTimeout(resolve, deps.retryDelayMs ?? 600));
        }
      }
    }

    if (failure instanceof ModelError) {
      if (UNCOUNTED_FAILURES.has(failure.kind)) {
        try {
          await deps.quota.release(user.id, allowance.feature, reservedDay);
        } catch (error) {
          deps.log.warn(`${voice.event}.release_failed`, {
            request_id: requestId,
            message: String(error).slice(0, 300),
          });
        }
      }
      return modelErrorResponse(failure, voice, call.refusal, requestId);
    }
    deps.log.error(`${voice.event}.gave_up`, {
      request_id: requestId,
      reason: failure.invalidOutput.slice(0, 300),
    });
    return errorResponse(502, "invalid_model_output", voice.unusable, requestId);
  };
}

/** 429 with the reset time: this person's allowance, or everyone's, is used up for today. */
function dailyLimitResponse(
  reservation: Extract<Awaited<ReturnType<Quota["reserve"]>>, { ok: false }>,
  voice: Voice,
  now: Date,
  requestId: string,
): Response {
  const seconds = secondsUntilReset(now);
  const when = describeReset(seconds);
  const headers = { "retry-after": String(seconds) };
  if (reservation.scope === "everyone") {
    return errorResponse(
      429,
      "daily_limit_everyone",
      `Guapo's AI has reached today's limit for everyone. It's back ${when}.`,
      requestId,
      headers,
    );
  }
  const { noun, meanwhile } = voice.allowance;
  const used = reservation.limit === 0
    ? `${capitalize(noun)} are off on this server.`
    : `You've used today's ${reservation.limit} ${noun}. More ${when}.`;
  return errorResponse(
    429,
    "daily_limit",
    meanwhile ? `${used} ${meanwhile}` : used,
    requestId,
    headers,
  );
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The app stopped waiting. Nobody reads this answer; it ends the work and the log says why. */
function clientGone(log: Logger, voice: Voice, requestId: string, attempt: number): Response {
  log.info(`${voice.event}.client_gone`, { request_id: requestId, attempt });
  return errorResponse(499, "client_closed_request", "The request was cancelled.", requestId);
}

function modelErrorResponse(
  error: ModelError,
  voice: Voice,
  refusal: ModelCall<unknown>["refusal"],
  requestId: string,
): Response {
  switch (error.kind) {
    case "rate_limited": {
      const retryAfter = error.retryAfterSeconds ?? 30;
      return errorResponse(
        429,
        "rate_limited",
        `${voice.agent}'s free quota is exhausted for now. Try again shortly.`,
        requestId,
        { "retry-after": String(retryAfter) },
      );
    }
    case "timeout":
      return errorResponse(
        504,
        "model_timeout",
        `${voice.agent} took too long. Try again.`,
        requestId,
      );
    case "cancelled":
      return errorResponse(499, "client_closed_request", "The request was cancelled.", requestId);
    case "unavailable":
      return errorResponse(
        503,
        "model_unavailable",
        `${voice.agent} is unavailable. Try again.`,
        requestId,
      );
    case "blocked":
      return errorResponse(
        422,
        refusal?.code ?? "image_rejected",
        refusal?.message ?? `${voice.agent} refused this image.`,
        requestId,
      );
    case "misconfigured":
      return errorResponse(
        500,
        "server_misconfigured",
        `${voice.feature} is misconfigured.`,
        requestId,
      );
  }
}
