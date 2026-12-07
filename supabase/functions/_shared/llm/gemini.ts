/**
 * Gemini implementation of VisionModel, over the plain REST API (no SDK, so
 * the request shape is visible and testable).
 *
 * Docs: https://ai.google.dev/gemini-api/docs/structured-output
 *       https://ai.google.dev/api/generate-content (FinishReason)
 *       https://ai.google.dev/gemini-api/docs/generate-content/gemini-3 (sampling parameters)
 *       https://ai.google.dev/gemini-api/docs/thinking (thought tokens count toward maxOutputTokens)
 */
import {
  ModelError,
  type StructuredRequest,
  type StructuredResponse,
  type VisionModel,
} from "./types.ts";

export interface GeminiOptions {
  readonly apiKey: string;
  /** e.g. "gemini-3.5-flash-lite" */
  readonly model: string;
  /** "minimal" | "low" | "medium" | "high"; omit to use the model's default. */
  readonly thinkingLevel?: string;
  readonly timeoutMs?: number;
  readonly baseUrl?: string;
  /** Injected in tests. */
  readonly fetch?: typeof fetch;
}

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_TIMEOUT_MS = 25_000;
/** Thinking tokens count against this too (docs: thinking), so callers that think raise it. */
const DEFAULT_MAX_OUTPUT_TOKENS = 1024;

/**
 * Finish reasons that can come with an empty answer without the model having
 * declined the input: it ran out of tokens, or stopped "naturally" with
 * nothing to say. Asking again may work. Every other reason (SAFETY,
 * BLOCKLIST, PROHIBITED_CONTENT, SPII, RECITATION, IMAGE_SAFETY, OTHER, and
 * any added later) means this input was refused, and would be again.
 */
const RETRYABLE_EMPTY_FINISH_REASONS: ReadonlySet<string> = new Set([
  "MAX_TOKENS",
  "STOP",
  "FINISH_REASON_UNSPECIFIED",
]);

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiResponse {
  candidates?: {
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  modelVersion?: string;
}

interface GeminiErrorBody {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: { "@type"?: string; retryDelay?: string }[];
  };
}

export class GeminiVisionModel implements VisionModel {
  readonly id: string;
  readonly #options: GeminiOptions;
  readonly #fetch: typeof fetch;

  constructor(options: GeminiOptions) {
    if (!options.apiKey) throw new Error("GeminiVisionModel needs an apiKey");
    if (!options.model) throw new Error("GeminiVisionModel needs a model");
    this.#options = options;
    this.#fetch = options.fetch ?? fetch;
    this.id = `gemini:${options.model}`;
  }

  /** The request body, exposed for tests and the smoke script. */
  buildBody(request: StructuredRequest): Record<string, unknown> {
    // No temperature, topP or topK: Gemini 3.x models ignore them and Google
    // says to remove them (later generations reject them with a 400). The
    // schema and the system prompt are what keep the answer consistent.
    const generationConfig: Record<string, unknown> = {
      responseMimeType: "application/json",
      responseJsonSchema: request.jsonSchema,
      maxOutputTokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    };
    if (this.#options.thinkingLevel) {
      generationConfig.thinkingConfig = { thinkingLevel: this.#options.thinkingLevel };
    }

    return {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [
        {
          role: "user",
          parts: request.image
            ? [
              { inlineData: { mimeType: request.image.mimeType, data: request.image.base64 } },
              { text: request.prompt },
            ]
            : [{ text: request.prompt }],
        },
      ],
      generationConfig,
    };
  }

  async generateStructured(request: StructuredRequest): Promise<StructuredResponse> {
    const baseUrl = this.#options.baseUrl ?? DEFAULT_BASE_URL;
    const url = `${baseUrl}/models/${encodeURIComponent(this.#options.model)}:generateContent`;
    const timeout = AbortSignal.timeout(this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;

    let body: GeminiResponse;
    try {
      const response = await this.#fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": this.#options.apiKey,
        },
        body: JSON.stringify(this.buildBody(request)),
        signal,
      });
      if (!response.ok) {
        throw await toModelError(response);
      }
      // The signal also covers reading the body, so a stall here is a timeout too.
      body = (await response.json()) as GeminiResponse;
    } catch (error) {
      throw toTransportError(error, signal);
    }

    if (body.promptFeedback?.blockReason) {
      throw new ModelError(
        "blocked",
        `Gemini blocked the request (${body.promptFeedback.blockReason}).`,
      );
    }

    const candidate = body.candidates?.[0];
    const text = (candidate?.content?.parts ?? [])
      .filter((part) => !part.thought && typeof part.text === "string")
      .map((part) => part.text)
      .join("");

    if (!text) {
      const reason = candidate?.finishReason;
      const kind = reason === undefined || RETRYABLE_EMPTY_FINISH_REASONS.has(reason)
        ? "unavailable"
        : "blocked";
      throw new ModelError(kind, `Gemini returned no text (${reason ?? "no candidates"}).`);
    }

    return {
      text,
      model: body.modelVersion ?? this.#options.model,
      usage: {
        inputTokens: body.usageMetadata?.promptTokenCount,
        outputTokens: body.usageMetadata?.candidatesTokenCount,
      },
    };
  }
}

/**
 * Anything thrown while calling Gemini or reading its answer. An abort is
 * judged by the signal's reason: our deadline (a TimeoutError) is "timeout",
 * the caller walking away is "cancelled".
 */
function toTransportError(error: unknown, signal: AbortSignal): ModelError {
  if (error instanceof ModelError) return error;
  if (isTimeout(error) || (signal.aborted && isTimeout(signal.reason))) {
    return new ModelError("timeout", "Gemini did not answer in time.", { cause: error });
  }
  if (signal.aborted) {
    return new ModelError("cancelled", "The caller stopped waiting for Gemini.", { cause: error });
  }
  if (error instanceof SyntaxError) {
    return new ModelError("unavailable", "Gemini's answer was not valid JSON.", { cause: error });
  }
  return new ModelError("unavailable", "Could not reach Gemini.", { cause: error });
}

function isTimeout(value: unknown): boolean {
  return value instanceof DOMException && value.name === "TimeoutError";
}

async function toModelError(response: Response): Promise<ModelError> {
  let body: GeminiErrorBody | undefined;
  try {
    body = (await response.json()) as GeminiErrorBody;
  } catch {
    body = undefined;
  }
  const message = body?.error?.message ?? response.statusText;
  const status = response.status;

  if (status === 429) {
    return new ModelError("rate_limited", `Gemini rate limit: ${message}`, {
      status,
      retryAfterSeconds: retryAfterSeconds(response, body),
    });
  }
  if (status >= 500) {
    return new ModelError("unavailable", `Gemini error ${status}: ${message}`, { status });
  }
  // 400 (bad schema / bad request), 401/403 (key), 404 (unknown model).
  return new ModelError("misconfigured", `Gemini rejected the request (${status}): ${message}`, {
    status,
  });
}

function retryAfterSeconds(
  response: Response,
  body: GeminiErrorBody | undefined,
): number | undefined {
  const header = response.headers.get("retry-after");
  if (header && /^\d+$/.test(header)) return Number(header);
  const delay = body?.error?.details?.find((detail) => detail.retryDelay)?.retryDelay;
  const match = delay ? /^(\d+(?:\.\d+)?)s$/.exec(delay) : null;
  return match?.[1] ? Math.ceil(Number(match[1])) : undefined;
}
