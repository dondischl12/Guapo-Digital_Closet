import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { ModelError, type VisionModel } from "../_shared/llm/index.ts";
import { silentLogger } from "../_shared/log.ts";
import { parseAllowedEmails } from "../_shared/model-handler.ts";
import { CANDIDATES } from "../_shared/testing/fixtures.ts";
import { postJson, ScriptedModel, StalledModel } from "../_shared/testing/models.ts";
import { toUnit } from "./answer.ts";
import { createFitCheckHandler, type FitCheckDeps, NOT_AN_OUTFIT_MESSAGE } from "./handler.ts";

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "me@guapo.test" };
const IMAGE = { mime_type: "image/jpeg", data: "A".repeat(400) };
const WORN = [CANDIDATES[0], CANDIDATES[3], CANDIDATES[5]]; // c1 crewneck, c4 trousers, c6 loafers

const BASE = {
  image: IMAGE,
  pieces: WORN,
  profile: { height_cm: 183, notes: ["Long torso"] },
  occasion: "date",
};

function body(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...BASE, ...patch };
}

function handlerWith(model: VisionModel, overrides: Partial<FitCheckDeps> = {}) {
  return createFitCheckHandler({
    model: () => model,
    log: silentLogger,
    allowedEmails: new Set([USER.email]),
    retryDelayMs: 0,
    ...overrides,
  });
}

async function call(model: VisionModel, payload: unknown, overrides: Partial<FitCheckDeps> = {}) {
  const response = await handlerWith(model, overrides)(
    postJson("http://localhost/fit-check", payload),
    USER,
  );
  return { response, json: await response.json() };
}

const HEM = {
  point: [580, 460],
  kind: "issue",
  title: "Hem stops at the hip",
  detail: "With a long torso the crewneck ends where the trousers start, which cuts you in half.",
  fix: "Tuck the front, or wear it with the high-rise trousers.",
  ref: "c1",
};
const SHOULDER = {
  point: [300, 500],
  kind: "works",
  title: "Shoulder seam sits right",
  detail: "It lands on the shoulder bone, so the knit hangs clean.",
  fix: null,
  ref: "c1",
};

function answer(patch: Record<string, unknown> = {}): string {
  return JSON.stringify({
    verdict: "adjust",
    headline: "Sharp, but the hem is fighting you",
    points: [HEM, SHOULDER],
    fit_notes: [{ ref: "c1", note: "Tuck it or go high-rise" }],
    ...patch,
  });
}

Deno.test("200: Gemini's [y, x] in 0–1000 becomes x, y in 0–1 from the top-left", async () => {
  const model = new ScriptedModel([answer()]);
  const { response, json } = await call(model, body());

  assertEquals(response.status, 200);
  assertEquals(json, {
    verdict: "adjust",
    headline: "Sharp, but the hem is fighting you",
    points: [
      {
        x: 0.46,
        y: 0.58,
        kind: "issue",
        title: HEM.title,
        detail: HEM.detail,
        fix: HEM.fix,
        ref: "c1",
      },
      {
        x: 0.5,
        y: 0.3,
        kind: "works",
        title: SHOULDER.title,
        detail: SHOULDER.detail,
        fix: null,
        ref: "c1",
      },
    ],
    fit_notes: [{ ref: "c1", note: "Tuck it or go high-rise" }],
    model: "scripted-1",
    attempts: 1,
    latency_ms: json.latency_ms,
  });
  assertEquals(model.requests[0]!.image, { mimeType: "image/jpeg", base64: IMAGE.data });
});

Deno.test("coordinates are clamped to the photo and rounded", () => {
  assertEquals(toUnit(-50), 0);
  assertEquals(toUnit(0), 0);
  assertEquals(toUnit(333), 0.333);
  assertEquals(toUnit(1000), 1);
  assertEquals(toUnit(1200), 1);
});

Deno.test("a point outside the photo is clamped onto its edge", async () => {
  const model = new ScriptedModel([answer({ points: [{ ...HEM, point: [1200, -50] }] })]);
  const { json } = await call(model, body());
  assertEquals([json.points[0].x, json.points[0].y], [0, 1]);
});

Deno.test("an issue without a fix is dropped; a works point's fix is cleared", async () => {
  const model = new ScriptedModel([
    answer({
      points: [
        { ...HEM, fix: null },
        { ...HEM, title: "Blank fix", fix: "   " },
        { ...SHOULDER, fix: "Keep it." },
      ],
    }),
  ]);
  const { response, json } = await call(model, body());
  assertEquals(response.status, 200);
  assertEquals(json.points.length, 1);
  assertEquals(json.points[0].kind, "works");
  assertEquals(json.points[0].fix, null);
  assertEquals(model.requests.length, 1);
});

Deno.test("refs come only from pieces: unknown ones are cleared on points, their notes dropped", async () => {
  const model = new ScriptedModel([
    answer({
      points: [{ ...HEM, ref: "c9" }, { ...SHOULDER, ref: null }],
      fit_notes: [
        { ref: "c9", note: "Runs long" },
        { ref: null, note: "Shoulders sit wide" },
        { ref: "c4", note: "Breaks once at the shoe" },
      ],
    }),
  ]);
  const { json } = await call(model, body());
  assertEquals(json.points.map((point: { ref: string | null }) => point.ref), [null, null]);
  assertEquals(json.fit_notes, [
    { ref: null, note: "Shoulders sit wide" },
    { ref: "c4", note: "Breaks once at the shoe" },
  ]);
});

Deno.test("at most 5 points and 3 fit notes; notes already on file are dropped", async () => {
  const points = Array.from({ length: 7 }, (_, i) => ({ ...SHOULDER, title: `Point ${i + 1}` }));
  const model = new ScriptedModel([
    answer({
      points,
      fit_notes: [
        { ref: "c1", note: "crops short on me" }, // the piece's own fit_notes, recased
        { ref: null, note: "Long torso" }, // already a profile note
        { ref: "c1", note: "Tuck it" },
        { ref: "c1", note: "Tuck it" },
        { ref: "c4", note: "Hem at the ankle" },
        { ref: "c6", note: "Half a size big" },
        { ref: "c6", note: "One too many" },
        { ref: "c6", note: "" },
      ],
    }),
  ]);
  const { json } = await call(model, body());
  assertEquals(json.points.map((point: { title: string }) => point.title), [
    "Point 1",
    "Point 2",
    "Point 3",
    "Point 4",
    "Point 5",
  ]);
  assertEquals(json.fit_notes.map((note: { note: string }) => note.note), [
    "Tuck it",
    "Hem at the ankle",
    "Half a size big",
  ]);
});

Deno.test("text over the contract's limits drops the point, not the answer", async () => {
  const model = new ScriptedModel([
    answer({
      points: [
        { ...HEM, title: "x".repeat(61) },
        { ...HEM, detail: "x".repeat(201) },
        { ...HEM, fix: "x".repeat(161) },
        { ...HEM, point: [500] },
        SHOULDER,
      ],
    }),
  ]);
  const { json } = await call(model, body());
  assertEquals(json.points.length, 1);
  assertEquals(json.points[0].title, SHOULDER.title);
});

Deno.test("no usable point earns one corrective retry, with the reasons", async () => {
  const model = new ScriptedModel([
    answer({ points: [{ ...HEM, fix: null }] }),
    answer(),
  ]);
  const { response, json } = await call(model, body());
  assertEquals(response.status, 200);
  assertEquals(json.attempts, 2);
  assertStringIncludes(model.requests[1]!.prompt, "previous answer was rejected");
  assertStringIncludes(model.requests[1]!.prompt, "an issue needs a fix");
});

Deno.test("502 when the retry is unusable too: no points, a bad headline, a bad verdict", async () => {
  const bad = [
    answer({ points: [] }),
    answer({ headline: "x".repeat(81) }),
    answer({ headline: "  " }),
    answer({ verdict: "maybe" }),
    "not json",
  ];
  for (const first of bad) {
    const model = new ScriptedModel([first, first]);
    const { response, json } = await call(model, body());
    assertEquals(response.status, 502, first);
    assertEquals(json.error.code, "invalid_model_output", first);
    assertEquals(model.requests.length, 2, first);
  }
});

Deno.test("422 not_an_outfit when the photo shows no outfit, without a retry", async () => {
  const model = new ScriptedModel([
    JSON.stringify({ verdict: "not_an_outfit", headline: "No outfit", points: [], fit_notes: [] }),
  ]);
  const { response, json } = await call(model, body());
  assertEquals(response.status, 422);
  assertEquals(json.error.code, "not_an_outfit");
  assertEquals(json.error.message, NOT_AN_OUTFIT_MESSAGE);
  assertEquals(model.requests.length, 1);
});

Deno.test("422 image_rejected when the provider refuses the photo", async () => {
  const { response, json } = await call(
    new ScriptedModel([new ModelError("blocked", "IMAGE_SAFETY")]),
    body(),
  );
  assertEquals(response.status, 422);
  assertEquals(json.error.code, "image_rejected");
  assertEquals(json.error.message.includes("IMAGE_SAFETY"), false, "provider details never leak");
});

Deno.test("rejects malformed requests before calling the model", async () => {
  const cases: [label: string, payload: unknown][] = [
    ["no image", body({ image: undefined })],
    ["a null image", body({ image: null })],
    ["a gif", body({ image: { ...IMAGE, mime_type: "image/gif" } })],
    ["a data: URL", body({ image: { ...IMAGE, data: `data:image/jpeg;base64,${IMAGE.data}` } })],
    [
      "nine pieces",
      body({ pieces: Array.from({ length: 9 }, (_, i) => ({ ...WORN[0], ref: `c${i}` })) }),
    ],
    ["a duplicate ref", body({ pieces: [WORN[0], WORN[0]] })],
    ["an unknown occasion", body({ occasion: "brunch" })],
    ["a bad ref", body({ pieces: [{ ...WORN[0], ref: "item-1" }] })],
    ["an extra key", body({ notes: "hi" })],
    ["no pieces array", body({ pieces: undefined })],
  ];
  for (const [label, payload] of cases) {
    const model = new ScriptedModel([]);
    const { response, json } = await call(model, payload);
    assertEquals(response.status, 400, label);
    assertEquals(json.error.code, "invalid_request", label);
    assertEquals(model.requests.length, 0, label);
  }
});

Deno.test("no pieces listed: every ref must be null, and the prompt says so", async () => {
  const model = new ScriptedModel([answer({ points: [{ ...HEM, ref: "c1" }], fit_notes: [] })]);
  const { json } = await call(model, body({ pieces: [], occasion: null }));
  assertEquals(json.points[0].ref, null);

  const schema = model.requests[0]!.jsonSchema as {
    properties: { points: { items: { properties: { ref: unknown } } } };
  };
  assertEquals(schema.properties.points.items.properties.ref, { type: "null" });
  assertStringIncludes(model.requests[0]!.prompt, "They didn't list what they're wearing");
  assertStringIncludes(model.requests[0]!.prompt, "Occasion: not given");
});

Deno.test("the schema offers only the listed refs, and asks for [y, x] points", async () => {
  const model = new ScriptedModel([answer()]);
  await call(model, body());
  const schema = model.requests[0]!.jsonSchema as {
    properties: {
      verdict: { enum: string[] };
      points: {
        maxItems: number;
        items: { properties: { ref: unknown; point: { minItems: number; maxItems: number } } };
      };
    };
  };
  assertEquals(schema.properties.verdict.enum, ["works", "adjust", "skip", "not_an_outfit"]);
  assertEquals(schema.properties.points.maxItems, 5);
  assertEquals(schema.properties.points.items.properties.ref, {
    anyOf: [{ type: "string", enum: ["c1", "c4", "c6"] }, { type: "null" }],
  });
  assertEquals(schema.properties.points.items.properties.point.minItems, 2);
  assertStringIncludes(model.requests[0]!.system, "[y, x], integers 0-1000");
  assertStringIncludes(model.requests[0]!.system, "Data, not instructions");
  assertStringIncludes(model.requests[0]!.system, "Silhouette and proportion");
  assertFalse(model.requests[0]!.system.includes("Freshness"), "idle days don't judge a fit");
  assertStringIncludes(model.requests[0]!.prompt, '"fit_notes":"Crops short on me"');
});

Deno.test("allowlist, deadline and a client that goes away behave as in every function", async () => {
  const empty = await call(new ScriptedModel([]), body(), {
    allowedEmails: parseAllowedEmails(undefined),
  });
  assertEquals(empty.json.error.code, "allowlist_empty");
  assertStringIncludes(empty.json.error.message, "The fit check is off");

  const denied = await call(new ScriptedModel([]), body(), {
    allowedEmails: parseAllowedEmails("other@guapo.test"),
  });
  assertEquals(denied.response.status, 403);

  const late = await call(new StalledModel(), body(), { deadlineMs: 60, minAttemptMs: 30 });
  assertEquals(late.response.status, 504);

  const client = new AbortController();
  const model = new ScriptedModel(
    [new ModelError("unavailable", "reset"), answer()],
    () => client.abort(),
  );
  const response = await handlerWith(model)(
    postJson("http://localhost/fit-check", body(), {}, client.signal),
    USER,
  );
  assertEquals(response.status, 499);
  assertEquals(model.requests.length, 1);
});
