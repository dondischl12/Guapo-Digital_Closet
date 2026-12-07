/**
 * Provider-neutral interface for "read this (and maybe look at this image),
 * answer in JSON". Swapping Gemini for another provider means adding one file
 * that implements VisionModel and one case in ./index.ts. Nothing else changes.
 */

export interface ImageInput {
  /** e.g. "image/jpeg" */
  readonly mimeType: string;
  /** Base64 without a data: prefix. */
  readonly base64: string;
}

export interface StructuredRequest {
  readonly system: string;
  readonly prompt: string;
  /** Omitted for text-only calls (style's outfits mode). */
  readonly image?: ImageInput;
  /** JSON Schema the provider should constrain its output to. */
  readonly jsonSchema: Record<string, unknown>;
  /**
   * Cap on generated tokens, thinking included. The provider's default suits a
   * short answer with minimal thinking (tagging); callers that think longer or
   * answer at length raise it.
   */
  readonly maxOutputTokens?: number;
  /**
   * Optional per-call abort signal (the provider adds its own timeout too).
   * Aborting with a "TimeoutError" DOMException (as `AbortSignal.timeout`
   * does) surfaces as kind "timeout"; any other abort as "cancelled".
   */
  readonly signal?: AbortSignal;
}

export interface StructuredResponse {
  /** Raw text the model produced; callers validate it. */
  readonly text: string;
  readonly model: string;
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number };
}

export interface VisionModel {
  readonly id: string;
  generateStructured(request: StructuredRequest): Promise<StructuredResponse>;
}

export type ModelErrorKind =
  /** Provider asked us to slow down (HTTP 429 / quota). */
  | "rate_limited"
  /** Provider is down or flaky; safe to retry once. */
  | "unavailable"
  /** We gave up waiting. */
  | "timeout"
  /** The caller aborted the call (the client went away). Never retried. */
  | "cancelled"
  /** Provider declined this input (safety, blocklist, recitation…); asking again won't help. */
  | "blocked"
  /** Bad key, unknown model, or a request the provider rejects. Not retryable; fix config. */
  | "misconfigured";

export class ModelError extends Error {
  readonly kind: ModelErrorKind;
  readonly status?: number;
  readonly retryAfterSeconds?: number;

  constructor(
    kind: ModelErrorKind,
    message: string,
    options: { status?: number; retryAfterSeconds?: number; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "ModelError";
    this.kind = kind;
    this.status = options.status;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }

  get retryable(): boolean {
    return this.kind === "unavailable" || this.kind === "timeout";
  }
}
