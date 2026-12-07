import { assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { GeminiVisionModel } from "./gemini.ts";
import { createVisionModelFromEnv, DEFAULT_GEMINI_MODEL } from "./index.ts";
import { ModelError, type StructuredRequest } from "./types.ts";

const REQUEST: StructuredRequest = {
  system: "system text",
  prompt: "prompt text",
  image: { mimeType: "image/jpeg", base64: "AAAA" },
  jsonSchema: { type: "object" },
};

interface Captured {
  url?: string;
  init?: RequestInit;
}

function stubFetch(response: Response, captured: Captured = {}): typeof fetch {
  return ((input: string | URL | Request, init?: RequestInit) => {
    captured.url = String(input);
    captured.init = init;
    return Promise.resolve(response);
  }) as typeof fetch;
}

function model(fetchImpl: typeof fetch, thinkingLevel?: string): GeminiVisionModel {
  return new GeminiVisionModel({
    apiKey: "test-key",
    model: "gemini-test",
    thinkingLevel,
    fetch: fetchImpl,
  });
}

Deno.test("sends image, prompt and JSON schema in Gemini's REST shape", async () => {
  const captured: Captured = {};
  const ok = Response.json({
    candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 80 },
    modelVersion: "gemini-test-001",
  });
  const result = await model(stubFetch(ok, captured), "minimal").generateStructured(REQUEST);

  assertEquals(
    captured.url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent",
  );
  const headers = new Headers(captured.init?.headers);
  assertEquals(headers.get("x-goog-api-key"), "test-key");
  const body = JSON.parse(String(captured.init?.body));
  assertEquals(body.systemInstruction.parts[0].text, "system text");
  assertEquals(body.contents[0].parts[0].inlineData, { mimeType: "image/jpeg", data: "AAAA" });
  assertEquals(body.contents[0].parts[1].text, "prompt text");
  assertEquals(body.generationConfig.responseMimeType, "application/json");
  assertEquals(body.generationConfig.responseJsonSchema, { type: "object" });
  assertEquals(body.generationConfig.thinkingConfig, { thinkingLevel: "minimal" });

  assertEquals(result, {
    text: '{"a":1}',
    model: "gemini-test-001",
    usage: { inputTokens: 300, outputTokens: 80 },
  });
});

Deno.test("a text-only request sends just the prompt, with no inlineData part", async () => {
  const captured: Captured = {};
  const ok = Response.json({ candidates: [{ content: { parts: [{ text: "{}" }] } }] });
  const { image: _image, ...textOnly } = REQUEST;
  await model(stubFetch(ok, captured)).generateStructured(textOnly);

  const body = JSON.parse(String(captured.init?.body));
  assertEquals(body.contents, [{ role: "user", parts: [{ text: "prompt text" }] }]);
  assertEquals(body.systemInstruction.parts[0].text, "system text");
});

Deno.test("caps output at 1024 tokens unless the call asks for more", () => {
  const gemini = model(stubFetch(new Response()));
  const config = (request: StructuredRequest) =>
    gemini.buildBody(request).generationConfig as Record<string, unknown>;
  assertEquals(config(REQUEST).maxOutputTokens, 1024);
  assertEquals(config({ ...REQUEST, maxOutputTokens: 8192 }).maxOutputTokens, 8192);
});

Deno.test("leaves sampling at the model's defaults, as Google asks for Gemini 3.x", () => {
  const config = model(stubFetch(new Response())).buildBody(REQUEST).generationConfig as Record<
    string,
    unknown
  >;
  for (const parameter of ["temperature", "topP", "topK"]) {
    assertEquals(config[parameter], undefined, `${parameter} must not be sent`);
  }
});

Deno.test("omits thinkingConfig when no level is configured", () => {
  const body = model(stubFetch(new Response()), "").buildBody(REQUEST);
  assertEquals((body.generationConfig as Record<string, unknown>).thinkingConfig, undefined);
});

Deno.test("ignores thought parts", async () => {
  const response = Response.json({
    candidates: [{ content: { parts: [{ text: "thinking…", thought: true }, { text: "{}" }] } }],
  });
  const result = await model(stubFetch(response)).generateStructured(REQUEST);
  assertEquals(result.text, "{}");
});

async function expectKind(response: Response, kind: string): Promise<ModelError> {
  const error = await assertRejects(() => model(stubFetch(response)).generateStructured(REQUEST));
  assertInstanceOf(error, ModelError);
  assertEquals(error.kind, kind);
  return error;
}

Deno.test("maps 429 to rate_limited with retry delay", async () => {
  const error = await expectKind(
    Response.json(
      { error: { code: 429, message: "quota", details: [{ retryDelay: "17s" }] } },
      { status: 429 },
    ),
    "rate_limited",
  );
  assertEquals(error.retryAfterSeconds, 17);
  assertEquals(error.retryable, false);
});

Deno.test("maps 5xx to retryable unavailable", async () => {
  const error = await expectKind(new Response("down", { status: 503 }), "unavailable");
  assertEquals(error.retryable, true);
});

Deno.test("maps 400/403/404 to misconfigured", async () => {
  for (const status of [400, 403, 404]) {
    await expectKind(Response.json({ error: { message: "nope" } }, { status }), "misconfigured");
  }
});

Deno.test("maps safety blocks to blocked", async () => {
  await expectKind(Response.json({ promptFeedback: { blockReason: "SAFETY" } }), "blocked");
  await expectKind(
    Response.json({ candidates: [{ content: { parts: [] }, finishReason: "SAFETY" }] }),
    "blocked",
  );
});

function emptyAnswer(finishReason: string): Response {
  return Response.json({ candidates: [{ content: { parts: [] }, finishReason }] });
}

Deno.test("an empty answer for any refusal reason is blocked, and never retried", async () => {
  const refusals = [
    "SAFETY",
    "RECITATION",
    "LANGUAGE",
    "OTHER",
    "BLOCKLIST",
    "PROHIBITED_CONTENT",
    "SPII",
    "IMAGE_SAFETY",
    "MALFORMED_RESPONSE",
    "SOME_REASON_ADDED_LATER",
  ];
  for (const reason of refusals) {
    const error = await expectKind(emptyAnswer(reason), "blocked");
    assertEquals(error.retryable, false, reason);
  }
});

Deno.test("an empty answer that ran out of tokens or just stopped may be retried", async () => {
  for (const reason of ["MAX_TOKENS", "STOP", "FINISH_REASON_UNSPECIFIED"]) {
    const error = await expectKind(emptyAnswer(reason), "unavailable");
    assertEquals(error.retryable, true, reason);
  }
  await expectKind(Response.json({}), "unavailable"); // no candidates, no block reason
});

Deno.test("maps network failures and unreadable answers to unavailable", async () => {
  const failing = (() => Promise.reject(new TypeError("connection reset"))) as typeof fetch;
  const error = await assertRejects(() => model(failing).generateStructured(REQUEST));
  assertInstanceOf(error, ModelError);
  assertEquals(error.kind, "unavailable");

  await expectKind(new Response("<html>oops</html>", { status: 200 }), "unavailable");
});

/** Answers with headers at once, then a body that stalls until the call's signal aborts it. */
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

Deno.test("a body that stalls past the timeout is a timeout, not a crash", async () => {
  const slow = new GeminiVisionModel({
    apiKey: "k",
    model: "gemini-test",
    timeoutMs: 20,
    fetch: stallingFetch,
  });
  const error = await assertRejects(() => slow.generateStructured(REQUEST));
  assertInstanceOf(error, ModelError);
  assertEquals(error.kind, "timeout");
  assertEquals(error.retryable, true);
});

Deno.test("the caller's deadline (a TimeoutError) is a timeout too", async () => {
  const error = await assertRejects(() =>
    model(stallingFetch).generateStructured({ ...REQUEST, signal: AbortSignal.timeout(20) })
  );
  assertInstanceOf(error, ModelError);
  assertEquals(error.kind, "timeout");
});

Deno.test("the caller walking away is cancelled, and never retried", async () => {
  const caller = new AbortController();
  const pending = model(stallingFetch).generateStructured({ ...REQUEST, signal: caller.signal });
  caller.abort();
  const error = await assertRejects(() => pending);
  assertInstanceOf(error, ModelError);
  assertEquals(error.kind, "cancelled");
  assertEquals(error.retryable, false);
});

Deno.test("createVisionModelFromEnv defaults to Gemini and the default model", () => {
  const env = new Map([["GEMINI_API_KEY", "k"]]);
  const vision = createVisionModelFromEnv({ get: (key: string) => env.get(key) });
  assertEquals(vision.id, `gemini:${DEFAULT_GEMINI_MODEL}`);
});

Deno.test("styling defaults to the tagging model, thinking a little more", () => {
  const env = new Map([["GEMINI_API_KEY", "k"], ["GEMINI_THINKING_LEVEL", "minimal"]]);
  const styling = createVisionModelFromEnv({ get: (key: string) => env.get(key) }, "styling");
  assertEquals(styling.id, `gemini:${DEFAULT_GEMINI_MODEL}`);
  assertInstanceOf(styling, GeminiVisionModel);
  const config = styling.buildBody(REQUEST).generationConfig as Record<string, unknown>;
  assertEquals(
    config.thinkingConfig,
    { thinkingLevel: "low" },
    "GEMINI_THINKING_LEVEL is tagging's",
  );
});

Deno.test("GEMINI_STYLE_MODEL and GEMINI_STYLE_THINKING_LEVEL change styling, not tagging", () => {
  const env = new Map([
    ["GEMINI_API_KEY", "k"],
    ["GEMINI_MODEL", "gemini-base"],
    ["GEMINI_STYLE_MODEL", "gemini-stronger"],
    ["GEMINI_STYLE_THINKING_LEVEL", "medium"],
  ]);
  const get = (key: string) => env.get(key);
  const styling = createVisionModelFromEnv({ get }, "styling");
  const tagging = createVisionModelFromEnv({ get });
  assertEquals(styling.id, "gemini:gemini-stronger");
  assertEquals(tagging.id, "gemini:gemini-base");
  assertInstanceOf(styling, GeminiVisionModel);
  assertInstanceOf(tagging, GeminiVisionModel);
  const thinking = (gemini: GeminiVisionModel) =>
    (gemini.buildBody(REQUEST).generationConfig as Record<string, unknown>).thinkingConfig;
  assertEquals(thinking(styling), { thinkingLevel: "medium" });
  assertEquals(thinking(tagging), { thinkingLevel: "minimal" });

  env.delete("GEMINI_STYLE_MODEL");
  assertEquals(createVisionModelFromEnv({ get }, "styling").id, "gemini:gemini-base");
});

Deno.test("createVisionModelFromEnv fails loudly without a key or with an unknown provider", () => {
  const empty = { get: (_key: string) => undefined };
  let message = "";
  try {
    createVisionModelFromEnv(empty);
  } catch (error) {
    message = (error as Error).message;
  }
  assertEquals(message.startsWith("GEMINI_API_KEY is not set"), true);

  const other = new Map([["LLM_PROVIDER", "mystery"]]);
  try {
    createVisionModelFromEnv({ get: (key: string) => other.get(key) });
    throw new Error("expected failure");
  } catch (error) {
    assertEquals((error as Error).message.startsWith("Unknown LLM_PROVIDER"), true);
  }
});
