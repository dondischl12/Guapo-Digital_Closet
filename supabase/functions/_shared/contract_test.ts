/**
 * The server's half of the app <-> function wire contract. The other half is
 * ios/Packages/GuapoCore/Tests/GuapoCoreTests/WireContractTests.swift.
 *
 * Each testing/contract/*.request.json file is exactly what the app encodes.
 * It goes through the real handler (with a scripted model), which must accept
 * it and answer exactly the matching *.response.json, which the app's tests
 * then decode. After an intended change, `make contract` re-records both sides.
 */
import { assertEquals } from "@std/assert";
import { createFitCheckHandler } from "../fit-check/handler.ts";
import { createStyleHandler } from "../style/handler.ts";
import type { ModelHandlerDeps } from "./model-handler.ts";
import { silentLogger } from "./log.ts";
import { postJson, ScriptedModel } from "./testing/models.ts";
import { MemoryQuota } from "./testing/quota.ts";

const FOLDER = new URL("./testing/contract/", import.meta.url);
const RECORDING = Deno.env.get("GUAPO_RECORD_CONTRACT") === "1";
const USER = { id: "11111111-1111-4111-8111-111111111111", email: "me@guapo.test" };

type Handler = (request: Request, user: typeof USER) => Promise<Response>;

function deps(answer: unknown): ModelHandlerDeps {
  return {
    model: () => new ScriptedModel([JSON.stringify(answer)]),
    log: silentLogger,
    quota: new MemoryQuota(),
    retryDelayMs: 0,
    // A frozen clock makes latency_ms 0, so the response file is stable.
    now: () => 0,
  };
}

async function readJson(name: string): Promise<unknown> {
  return JSON.parse(await Deno.readTextFile(new URL(name, FOLDER)));
}

async function checkContract(name: string, handler: Handler): Promise<void> {
  const request = await readJson(`${name}.request.json`);
  const response = await handler(postJson(`http://localhost/${name}`, request), USER);
  const body = await response.json();
  assertEquals(
    response.status,
    200,
    `The app's ${name} request was refused: ${JSON.stringify(body)}`,
  );

  const file = `${name}.response.json`;
  if (RECORDING) {
    await Deno.writeTextFile(new URL(file, FOLDER), JSON.stringify(body, null, 2) + "\n");
    return;
  }
  assertEquals(
    body,
    await readJson(file),
    `${file} no longer matches the handler's answer. If intended, run \`make contract\`.`,
  );
}

Deno.test("contract: the app's outfits request is accepted and answered as recorded", async () => {
  // c2 (the coat) is pinned; rediscover asks for a piece idle 30+ days, which
  // the coat already is. Four outfits for count 3: the spare is dropped.
  const look = (name: string, pieces: Record<string, string>) => ({
    pieces: { outerwear: "c2", ...pieces },
    name,
    reason: "The coat handles 6–11° and the rain; the rest keeps it easy.",
  });
  const answer = {
    read_as: { formality: { min: 2, max: 3 }, vibe: ["minimal"] },
    outfits: [
      look("The charcoal layer", { top: "c3", bottom: "c6", shoes: "c10" }),
      look("The navy column", { top: "c4", bottom: "c7", shoes: "c9" }),
      look("The quiet edit", { top: "c5", bottom: "c7", shoes: "c10", accessory: "c12" }),
      look("The easy pairing", { top: "c3", bottom: "c8", shoes: "c11" }),
    ],
  };
  await checkContract("style-outfits", createStyleHandler(deps(answer)));
});

Deno.test("contract: the app's inspo request is accepted and answered as recorded", async () => {
  const answer = {
    outfits: [{
      pieces: { outerwear: "c1", top: "c4", bottom: "c7", shoes: "c9" },
      name: "The camel layer",
      reason: "Your trench and overshirt stand in for the photo's long coat and shirt jacket.",
    }],
    missing: [{ slot: "accessory", description: "A charcoal wool scarf" }],
  };
  await checkContract("style-inspo", createStyleHandler(deps(answer)));
});

Deno.test("contract: the app's fit-check request is accepted and answered as recorded", async () => {
  const answer = {
    verdict: "adjust",
    headline: "Close: the trousers are the one thing off",
    points: [
      {
        point: [180, 500],
        kind: "works",
        title: "Coat shoulders",
        detail: "The shoulder seam sits right at your shoulder.",
        fix: null,
        ref: "c1",
      },
      {
        point: [820, 480],
        kind: "issue",
        title: "Trouser break",
        detail: "The hem pools on the boot and shortens your leg.",
        fix: "Take the hem up about 2 cm.",
        ref: "c3",
      },
    ],
    fit_notes: [{ ref: "c3", note: "Runs long; hem for boots" }],
  };
  await checkContract("fit-check", createFitCheckHandler(deps(answer)));
});
