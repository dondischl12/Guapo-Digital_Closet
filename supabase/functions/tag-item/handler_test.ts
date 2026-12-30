import { assertEquals, assertStringIncludes } from "@std/assert";
import { VALID_TAGS } from "../_shared/testing/fixtures.ts";
import { ScriptedModel, StalledModel } from "../_shared/testing/models.ts";
import { ModelError, type VisionModel } from "../_shared/llm/index.ts";
import { GeminiVisionModel } from "../_shared/llm/gemini.ts";
import { silentLogger } from "../_shared/log.ts";
import { MemoryQuota } from "../_shared/testing/quota.ts";
import { createTagItemHandler, type TagItemDeps } from "./handler.ts";

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "me@guapo.test" };
const IMAGE_B64 = "A".repeat(400);

function handlerWith(model: VisionModel, overrides: Partial<TagItemDeps> = {}) {
  return createTagItemHandler({
    model: () => model,
    log: silentLogger,
    quota: new MemoryQuota(),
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
  assertStringIncludes(model.requests[0]!.system, "suede jacket");
  assertStringIncludes(model.requests[0]!.system, "long-sleeve undershirt");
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
    quota: new MemoryQuota(),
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

// --- Daily allowances -----------------------------------------------------------

const LIMITED = { perPerson: { tag_item: 2, style: 5, fit_check: 5 }, everyone: 100 };
/** 19:00 UTC: the allowances reset in five hours. */
const EVENING = () => new Date("2026-12-08T19:00:00Z");

Deno.test("each call counts against the person's allowance, then 429 says when it resets", async () => {
  const quota = new MemoryQuota(LIMITED);
  const model = new ScriptedModel([JSON.stringify(VALID_TAGS), JSON.stringify(VALID_TAGS)]);
  const handler = handlerWith(model, { quota, today: EVENING });

  assertEquals((await handler(post(VALID_BODY), USER)).status, 200);
  assertEquals((await handler(post(VALID_BODY), USER)).status, 200);
  const refused = await handler(post(VALID_BODY), USER);

  assertEquals(refused.status, 429);
  assertEquals(refused.headers.get("retry-after"), String(5 * 3600));
  const body = await refused.json();
  assertEquals(body.error.code, "daily_limit");
  assertEquals(
    body.error.message,
    "You've used today's 2 AI tags. More in 5 hours. " +
      "You can still add pieces and fill in the tags yourself.",
  );
  assertEquals(model.requests.length, 2, "the refused call never reaches the model");
  assertEquals(quota.count(USER.id, "tag_item"), 2);
});

Deno.test("everyone's cap refuses anyone once it's reached, with its own code", async () => {
  const quota = new MemoryQuota({ ...LIMITED, everyone: 1 });
  const model = new ScriptedModel([JSON.stringify(VALID_TAGS)]);
  const handler = handlerWith(model, { quota, today: EVENING });

  assertEquals((await handler(post(VALID_BODY), USER)).status, 200);
  const refused = await handler(post(VALID_BODY), { id: "friend", email: "friend@guapo.test" });

  assertEquals(refused.status, 429);
  const body = await refused.json();
  assertEquals(body.error.code, "daily_limit_everyone");
  assertEquals(
    body.error.message,
    "Guapo's AI has reached today's limit for everyone. It's back in 5 hours.",
  );
  assertEquals(model.requests.length, 1);
});

Deno.test("an allowance of 0 turns the feature off", async () => {
  const quota = new MemoryQuota({ ...LIMITED, perPerson: { ...LIMITED.perPerson, tag_item: 0 } });
  const response = await handlerWith(new ScriptedModel([]), { quota })(post(VALID_BODY), USER);
  assertEquals(response.status, 429);
  assertStringIncludes((await response.json()).error.message, "AI tags are off on this server.");
});

Deno.test("a malformed request never uses the allowance", async () => {
  const quota = new MemoryQuota(LIMITED);
  const response = await handlerWith(new ScriptedModel([]), { quota })(post({}), USER);
  assertEquals(response.status, 400);
  assertEquals(quota.count(USER.id, "tag_item"), 0);
});

Deno.test("a call the model service failed is handed back; a bad answer still counts", async () => {
  const outage = new MemoryQuota(LIMITED);
  const down = new ScriptedModel([
    new ModelError("unavailable", "overloaded"),
    new ModelError("unavailable", "overloaded"),
  ]);
  assertEquals((await handlerWith(down, { quota: outage })(post(VALID_BODY), USER)).status, 503);
  assertEquals(outage.count(USER.id, "tag_item"), 0);
  assertEquals(outage.released, [{ userId: USER.id, feature: "tag_item", day: "2026-12-08" }]);

  const unusable = new MemoryQuota(LIMITED);
  const garbled = new ScriptedModel(["not json", "still not json"]);
  assertEquals(
    (await handlerWith(garbled, { quota: unusable })(post(VALID_BODY), USER)).status,
    502,
  );
  assertEquals(unusable.count(USER.id, "tag_item"), 1);
  assertEquals(unusable.released.length, 0);
});

Deno.test("fails closed when the allowance can't be checked", async () => {
  const quota = new MemoryQuota(LIMITED);
  quota.failWith = new Error("connection refused");
  const model = new ScriptedModel([JSON.stringify(VALID_TAGS)]);
  const response = await handlerWith(model, { quota })(post(VALID_BODY), USER);

  assertEquals(response.status, 503);
  const body = await response.json();
  assertEquals(body.error.code, "quota_unavailable");
  assertEquals(body.error.message, "Tagging is unavailable right now. Try again shortly.");
  assertEquals(model.requests.length, 0);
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
