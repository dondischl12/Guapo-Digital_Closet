// The app and the Edge Functions implement one contract (docs/STYLIST_API.md)
// in several languages. The golden files in
// supabase/functions/_shared/testing/contract pin it from every side:
//
// 1. Here (and in GuapoCore's WireContractTests), the client encodes fixed
//    requests and must match the `*.request.json` files.
// 2. `supabase/functions/_shared/contract_test.ts` sends those same files
//    through the real handlers (with a scripted model) and must answer exactly
//    the `*.response.json` files.
// 3. Back here, the client decodes those responses into looks and fit notes.
//
// The goldens are recorded from Swift (`make contract`); this suite only reads
// them, so the web client is held to the same bytes the iOS app sends.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lookItemIds } from "../looks/look";
import type { Look } from "../looks/look";
import type { Item } from "../models/item";
import { sampleCloset } from "../samples/sample-closet";
import { BOSTON, REPOSITORY_ROOT, TEST_TODAY, weather } from "../test-support";
import { CandidatePool } from "./candidate-pool";
import {
  decodeFitCheckResponse,
  encodeFitCheckRequest,
  fitCheckResult,
  makeFitCheckRequest,
} from "./fit-check";
import type { FitCheckRequest } from "./fit-check";
import { LocalStylist } from "./local-stylist";
import { makeStyleContext } from "./style-context";
import type { StyleContext } from "./style-context";
import {
  decodeStyleResponse,
  encodeStyleRequest,
  looksFromStyleResponse,
  makeStyleRequest,
} from "./style-wire";
import type { StyleRequest } from "./style-wire";

const FOLDER = join(REPOSITORY_ROOT, "supabase/functions/_shared/testing/contract");

function golden(name: string): string {
  return readFileSync(join(FOLDER, name), "utf8");
}

/**
 * What Swift's JSONEncoder writes with `[.prettyPrinted, .sortedKeys,
 * .withoutEscapingSlashes]`, the format the goldens are recorded in: sorted
 * keys, two-space indent, `"key" : value`, empty containers as `[\n\n<indent>]`,
 * and a trailing newline. Keys sort by UTF-16 code unit, as Swift's do.
 */
function swiftPrettyJson(value: unknown): string {
  const write = (node: unknown, indent: string): string => {
    const inner = `${indent}  `;
    if (Array.isArray(node)) {
      if (node.length === 0) return `[\n\n${indent}]`;
      return `[\n${node.map((element) => inner + write(element, inner)).join(",\n")}\n${indent}]`;
    }
    if (node !== null && typeof node === "object") {
      const keys = Object.keys(node).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      if (keys.length === 0) return `{\n\n${indent}}`;
      const record = node as Record<string, unknown>;
      const lines = keys.map(
        (key) => `${inner}${JSON.stringify(key)} : ${write(record[key], inner)}`,
      );
      return `{\n${lines.join(",\n")}\n${indent}}`;
    }
    return JSON.stringify(node);
  };
  return `${write(JSON.parse(JSON.stringify(value)), "")}\n`;
}

describe("Wire contract", () => {
  const snapshot = sampleCloset(TEST_TODAY, BOSTON);

  function named(name: string): Item {
    const item = snapshot.items.find((candidate) => candidate.name === name);
    if (item === undefined) throw new Error(`no ${name} in the sample closet`);
    return item;
  }

  function pool(context: StyleContext): CandidatePool {
    return new CandidatePool({
      items: snapshot.items,
      stats: snapshot.stats,
      today: TEST_TODAY,
      context,
      profile: snapshot.fitProfile,
      timeZone: BOSTON,
    });
  }

  /** Stands in for a photo: the server checks the base64, not the pixels. */
  const photo = Uint8Array.from({ length: 120 }, (_, index) => index);

  const rainyDay = weather(6, 11, true);

  function outfitsRequest(): StyleRequest {
    const context = makeStyleContext({
      occasion: "date",
      request: "nothing too dressy, a bit minimal",
      rediscover: true,
      pinned: named("Long charcoal coat").id,
      weather: rainyDay,
    });
    return makeStyleRequest({
      mode: "outfits",
      count: 3,
      pool: pool(context),
      profile: snapshot.fitProfile,
    });
  }

  function inspoRequest(): StyleRequest {
    const context = makeStyleContext({ occasion: "everyday", weather: weather(2, 11, true) });
    return makeStyleRequest({
      mode: "inspo",
      count: 1,
      pool: pool(context),
      profile: snapshot.fitProfile,
      image: photo,
    });
  }

  function fitCheckRequest(): FitCheckRequest {
    const pieces = [
      "Long charcoal coat",
      "Oatmeal crewneck",
      "Grey wide-leg trousers",
      "Suede boots",
    ].map(named);
    const idle = pool(makeStyleContext());
    return makeFitCheckRequest({
      photo,
      pieces,
      idleDays: (item) => idle.idleDays(item),
      profile: snapshot.fitProfile,
      occasion: "date",
    });
  }

  // MARK: Requests: the client's half

  function expectMatchesGolden(body: unknown, name: string) {
    const file = golden(`${name}.request.json`);
    const message = `${name}.request.json no longer matches what the client sends.`;
    expect(JSON.parse(JSON.stringify(body)), message).toStrictEqual(JSON.parse(file));
    // Byte for byte too, in the recorder's format, as the Swift suite checks.
    expect(swiftPrettyJson(body), message).toBe(file);
  }

  it("the outfits request matches the golden", () => {
    expectMatchesGolden(encodeStyleRequest(outfitsRequest()), "style-outfits");
  });

  it("the inspo request matches the golden", () => {
    expectMatchesGolden(encodeStyleRequest(inspoRequest()), "style-inspo");
  });

  it("the fit-check request matches the golden", () => {
    expectMatchesGolden(encodeFitCheckRequest(fitCheckRequest()), "fit-check");
  });

  // MARK: Responses: the server's half, read by the client

  function response(name: string): unknown {
    return JSON.parse(golden(`${name}.response.json`));
  }

  function names(look: Look): string[] {
    return lookItemIds(look).flatMap((id) => {
      const item = snapshot.items.find((candidate) => candidate.id === id);
      return item === undefined ? [] : [item.name];
    });
  }

  it("the outfits response becomes three looks around the pin", () => {
    const request = outfitsRequest();
    const answer = decodeStyleResponse(response("style-outfits"));
    const looks = looksFromStyleResponse(
      request,
      answer,
      new LocalStylist(pool(request.styleContext)),
    );

    expect(looks).toHaveLength(3);
    const coat = named("Long charcoal coat").id;
    for (const styled of looks) {
      expect(styled.source).toBe("stylist");
      expect(styled.look.outerwear).toBe(coat);
      expect(styled.name !== "" && styled.reason !== "").toBe(true);
    }
    expect(new Set(looks.map((styled) => JSON.stringify(styled.look))).size).toBe(3);
    expect(answer.readAs).toEqual({ formality: { min: 2, max: 3 }, vibes: ["minimal"] });
  });

  it("the inspo response becomes the closest look and what's missing", () => {
    const request = inspoRequest();
    const answer = decodeStyleResponse(response("style-inspo"));
    const looks = looksFromStyleResponse(
      request,
      answer,
      new LocalStylist(pool(request.styleContext)),
    );

    expect(looks).toHaveLength(1);
    const look = looks[0];
    expect(look === undefined ? [] : names(look.look)).toEqual([
      "Camel wool trench",
      "Navy overshirt",
      "Indigo straight jeans",
      "Suede boots",
    ]);
    expect(answer.missing.length).toBeGreaterThan(0);
    expect(answer.missing.every((piece) => piece.description !== "")).toBe(true);
  });

  it("the fit-check response becomes numbered pins and notes", () => {
    const request = fitCheckRequest();
    const result = fitCheckResult(request, decodeFitCheckResponse(response("fit-check")));

    expect(result.verdict).toBe("adjust");
    expect(result.points.map((point) => point.number)).toEqual(
      result.points.map((_, index) => index + 1),
    );
    expect(
      result.points.every((point) => point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1),
    ).toBe(true);
    const trousers = named("Grey wide-leg trousers").id;
    expect(
      result.points.some(
        (point) => point.kind === "issue" && point.itemId === trousers && point.fix !== null,
      ),
    ).toBe(true);
    expect(result.notes.some((note) => note.itemId === trousers)).toBe(true);
    expect(result.itemIds).toHaveLength(4);
  });
});
