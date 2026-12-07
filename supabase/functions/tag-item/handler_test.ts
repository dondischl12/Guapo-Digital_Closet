import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { VALID_TAGS } from "../_shared/testing/fixtures.ts";
import {
  ModelError,
  type StructuredRequest,
  type StructuredResponse,
  type VisionModel,
} from "../_shared/llm/index.ts";
import { GeminiVisionModel } from "../_shared/llm/gemini.ts";
import { silentLogger } from "../_shared/log.ts";
import { createTagItemHandler, parseAllowedEmails, type TagItemDeps } from "./handler.ts";

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "me@guapo.test" };
const IMAGE_B64 = "A".repeat(400);

type Step = string | ModelError;

/** A model that replays scripted answers and records every request. */
class ScriptedModel implements VisionModel {
  readonly id = "scripted";
  readonly requests: StructuredRequest[] = [];
  #steps: Step[];
  #onCall: () => void;

  /** `onCall` runs during each call: advance a fake clock, abort the client… */
  constructor(steps: Step[], onCall: () => void = () => {}) {
    this.#steps = [...steps];
    this.#onCall = onCall;
  }

  generateStructured(request: StructuredRequest): Promise<StructuredResponse> {
    this.requests.push(request);
    this.#onCall();
    const step = this.#steps.shift();
    if (step === undefined) throw new Error("ScriptedModel ran out of steps");
    if (step instanceof ModelError) return Promise.reject(step);
    return Promise.resolve({ text: step, model: "scripted-1" });
  }
}

/** A model that never answers: it fails only when its call's signal aborts, as a provider would. */
class StalledModel implements VisionModel {
  readonly id = "stalled";
  readonly requests: StructuredRequest[] = [];

  generateStructured(request: StructuredRequest): Promise<StructuredResponse> {
    this.requests.push(request);
    const signal = request.signal;
    assert(signal, "the handler passes every call a signal");
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        const timedOut = signal.reason instanceof DOMException &&
          signal.reason.name === "TimeoutError";
        reject(new ModelError(timedOut ? "timeout" : "cancelled", "aborted"));
      }, { once: true });
    });
  }
}

function handlerWith(model: VisionModel, overrides: Partial<TagItemDeps> = {}) {
  return createTagItemHandler({
    model: () => model,
    log: silentLogger,
    allowedEmails: new Set([USER.email]),
    retryDelayMs: 0,
    ...overrides,
  });
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/tag-item", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const VALID_BODY = { image: { mime_type: "image/jpeg", data: IMAGE_B64 } };

Deno.test("200 with normalized tags on a clean first answer", async () => {
  const model = new ScriptedModel([JSON.stringify({ ...VALID_TAGS, name: "oatmeal crewneck" })]);
  const response = await handlerWith(model)(post(VALID_BODY), USER);

  assertEquals(response.status, 200);
  assertEquals(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assertEquals(body.tags, VALID_TAGS);
  assertEquals(body.attempts, 1);
  assertEquals(body.model, "scripted-1");
  assertEquals(model.requests[0]?.image, { mimeType: "image/jpeg", base64: IMAGE_B64 });
});

Deno.test("retries once with the validation error when the first answer is invalid", async () => {
  const model = new ScriptedModel(["not json", JSON.stringify(VALID_TAGS)]);
  const response = await handlerWith(model)(post(VALID_BODY), USER);

  assertEquals(response.status, 200);
  assertEquals((await response.json()).attempts, 2);
  assertEquals(model.requests.length, 2);
  assertStringIncludes(model.requests[1]!.prompt, "previous answer was rejected");
  assertStringIncludes(model.requests[1]!.prompt, "not valid JSON");
});

Deno.test("502 after two invalid answers, and never a third model call", async () => {
  const model = new ScriptedModel([
    JSON.stringify({ ...VALID_TAGS, category: "hat" }),
    JSON.stringify({ ...VALID_TAGS, formality: 9 }),
  ]);
  const response = await handlerWith(model)(post(VALID_BODY), USER);

  assertEquals(response.status, 502);
  assertEquals((await response.json()).error.code, "invalid_model_output");
  assertEquals(model.requests.length, 2);
});

Deno.test("retries a transient outage once, then succeeds", async () => {
  const model = new ScriptedModel([
    new ModelError("unavailable", "503"),
    JSON.stringify(VALID_TAGS),
  ]);
  const response = await handlerWith(model)(post(VALID_BODY), USER);
  assertEquals(response.status, 200);
  assertEquals(model.requests.length, 2);
});

Deno.test("does not retry a second transient outage", async () => {
  const model = new ScriptedModel([
    new ModelError("timeout", "slow"),
    new ModelError("timeout", "slow again"),
  ]);
  const response = await handlerWith(model)(post(VALID_BODY), USER);
  assertEquals(response.status, 504);
  assertEquals((await response.json()).error.code, "model_timeout");
});

Deno.test("maps model errors to client-safe responses", async () => {
  const cases: [ModelError, number, string][] = [
    [new ModelError("rate_limited", "quota", { retryAfterSeconds: 12 }), 429, "rate_limited"],
    [new ModelError("blocked", "safety"), 422, "image_rejected"],
    [new ModelError("misconfigured", "bad key"), 500, "server_misconfigured"],
  ];
  for (const [error, status, code] of cases) {
    const response = await handlerWith(new ScriptedModel([error]))(post(VALID_BODY), USER);
    assertEquals(response.status, status);
    const body = await response.json();
    assertEquals(body.error.code, code);
    assertEquals(body.error.message.includes("bad key"), false, "provider details never leak");
    if (code === "rate_limited") assertEquals(response.headers.get("retry-after"), "12");
  }
});

Deno.test("500 when the model cannot be configured", async () => {
  const handler = createTagItemHandler({
    model: () => {
      throw new Error("GEMINI_API_KEY is not set");
    },
    log: silentLogger,
    allowedEmails: new Set([USER.email]),
  });
  const response = await handler(post(VALID_BODY), USER);
  assertEquals(response.status, 500);
  const body = await response.json();
  assertEquals(body.error.code, "server_misconfigured");
  assertEquals(typeof body.request_id, "string");
});

Deno.test("rejects malformed requests before calling the model", async () => {
  const model = new ScriptedModel([]);
  const handler = handlerWith(model);
  const cases: [Request, number][] = [
    [new Request("http://localhost/tag-item", { method: "GET" }), 405],
    [post(VALID_BODY, { "content-type": "text/plain" }), 415],
    [post("{not json"), 400],
    [post({}), 400],
    [post({ image: { mime_type: "image/gif", data: IMAGE_B64 } }), 400],
    [
      post({ image: { mime_type: "image/jpeg", data: "data:image/jpeg;base64," + IMAGE_B64 } }),
      400,
    ],
    [post({ image: { mime_type: "image/jpeg", data: "AAAA" } }), 400],
    [post({ ...VALID_BODY, extra: true }), 400],
    [post(VALID_BODY, { "content-length": String(10 * 1024 * 1024) }), 413],
  ];
  for (const [request, status] of cases) {
    const response = await handler(request, USER);
    assertEquals(response.status, status, `${request.method} → ${status}`);
  }
  assertEquals(model.requests.length, 0);
});

Deno.test("enforces the ALLOWED_EMAILS allowlist", async () => {
  const allowed = parseAllowedEmails(" Me@Guapo.test, other@guapo.test ");
  const ok = await handlerWith(new ScriptedModel([JSON.stringify(VALID_TAGS)]), {
    allowedEmails: allowed,
  })(post(VALID_BODY), USER);
  assertEquals(ok.status, 200);

  const model = new ScriptedModel([]);
  const denied = await handlerWith(model, { allowedEmails: allowed })(post(VALID_BODY), {
    id: "x",
    email: "stranger@example.com",
  });
  assertEquals(denied.status, 403);
  assertEquals(model.requests.length, 0);
});

Deno.test("an empty ALLOWED_EMAILS refuses everyone, with a code that says why", async () => {
  for (const value of [undefined, "", " , "]) {
    const allowed = parseAllowedEmails(value);
    assertEquals(allowed.size, 0);

    const model = new ScriptedModel([]);
    const response = await handlerWith(model, { allowedEmails: allowed })(post(VALID_BODY), USER);
    assertEquals(response.status, 500);
    const body = await response.json();
    assertEquals(body.error.code, "allowlist_empty");
    assertStringIncludes(body.error.message, "ALLOWED_EMAILS");
    assertEquals(model.requests.length, 0);
  }
});

// --- Deadline ------------------------------------------------------------------

Deno.test("answers 504 at the deadline instead of outliving the app", async () => {
  const model = new StalledModel();
  const response = await handlerWith(model, { deadlineMs: 60, minAttemptMs: 30 })(
    post(VALID_BODY),
    USER,
  );
  assertEquals(response.status, 504);
  assertEquals((await response.json()).error.code, "model_timeout");
  assertEquals(model.requests.length, 1, "no retry once the budget is spent");
  assertEquals(model.requests[0]!.signal!.aborted, true);
});

Deno.test("does not start a retry with too little of the deadline left", async () => {
  // Fake clock: each call "takes" the given time. Deadline 40 s, retries need 10 s.
  const cases: [callMs: number, status: number, calls: number][] = [
    [29_000, 200, 2],
    [31_000, 503, 1],
  ];
  for (const [callMs, expectedStatus, expectedCalls] of cases) {
    let clock = 0;
    const model = new ScriptedModel(
      [new ModelError("unavailable", "503"), JSON.stringify(VALID_TAGS)],
      () => (clock += callMs),
    );
    const response = await handlerWith(model, { now: () => clock })(post(VALID_BODY), USER);
    assertEquals(response.status, expectedStatus, `first call took ${callMs} ms`);
    assertEquals(model.requests.length, expectedCalls);
  }
});

Deno.test("skips the corrective retry when time is short, and says the answer was unusable", async () => {
  let clock = 0;
  const model = new ScriptedModel(
    ["not json", JSON.stringify(VALID_TAGS)],
    () => (clock += 35_000),
  );
  const response = await handlerWith(model, { now: () => clock })(post(VALID_BODY), USER);
  assertEquals(response.status, 502);
  assertEquals((await response.json()).error.code, "invalid_model_output");
  assertEquals(model.requests.length, 1);
});

Deno.test("stops, without retrying, when the app goes away", async () => {
  const client = new AbortController();
  // The provider sees a failed call ("unavailable" would normally be retried).
  const model = new ScriptedModel(
    [new ModelError("unavailable", "connection reset"), JSON.stringify(VALID_TAGS)],
    () => client.abort(),
  );
  const request = new Request("http://localhost/tag-item", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(VALID_BODY),
    signal: client.signal,
  });
  const response = await handlerWith(model)(request, USER);
  assertEquals(response.status, 499);
  assertEquals((await response.json()).error.code, "client_closed_request");
  assertEquals(model.requests.length, 1);
  assertEquals(model.requests[0]!.signal!.aborted, true, "the call's signal follows the client");
});

Deno.test("a deadline hit while Gemini's body is still arriving is a 504, not a 500", async () => {
  // Headers arrive, then the body stalls until the call's signal aborts it.
  const stallingFetch = ((_input: string | URL | Request, init?: RequestInit) => {
    const signal = init?.signal;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"candidates": ['));
        signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
      },
    });
    return Promise.resolve(new Response(body, { headers: { "content-type": "application/json" } }));
  }) as typeof fetch;
  const gemini = new GeminiVisionModel({ apiKey: "k", model: "gemini-test", fetch: stallingFetch });

  const response = await handlerWith(gemini, { deadlineMs: 60, minAttemptMs: 30 })(
    post(VALID_BODY),
    USER,
  );
  assertEquals(response.status, 504);
  assertEquals((await response.json()).error.code, "model_timeout");
});
