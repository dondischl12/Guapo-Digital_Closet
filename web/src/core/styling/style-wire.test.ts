import { describe, expect, it } from "vitest";
import { makeLook } from "../looks/look";
import { makeItem } from "../models/item";
import type { Item } from "../models/item";
import { EMPTY_FIT_PROFILE } from "../models/records";
import { addDays, startOfDay } from "../support/calendar-day";
import type { Uuid } from "../support/wire";
import type { GarmentCategory, Vibe } from "../taxonomy/taxonomy";
import { BOSTON, newId, TEST_TODAY } from "../test-support";
import { CandidatePool } from "./candidate-pool";
import {
  decodeFitCheckResponse,
  encodeFitCheckInsert,
  encodeFitCheckRequest,
  FIT_CHECK_MAX_PIECES,
  fitCheckIssues,
  fitCheckResult,
  makeFitCheckRequest,
  makeFitPoint,
} from "./fit-check";
import { LocalStylist } from "./local-stylist";
import { makeStyleContext } from "./style-context";
import type { StyleContext } from "./style-context";
import {
  candidateWire,
  decodeStyledLook,
  decodeStyleResponse,
  encodeStyledLook,
  encodeStyleRequest,
  formalityBoundsRange,
  looksFromStyleResponse,
  makeStyleRequest,
  MAX_STYLE_CANDIDATES,
} from "./style-wire";
import type { StyledLook, StyleMode, StyleRequest, StyleResponse } from "./style-wire";

/** Round-trips through JSON text, so the assertions see exactly what goes over the wire. */
function object(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function styled(
  name: string,
  category: GarmentCategory,
  options: { formality?: number; fitNotes?: string | null; vibes?: readonly Vibe[] } = {},
): Item {
  const id = newId();
  return makeItem({
    id,
    createdAt: startOfDay(addDays(TEST_TODAY, -100), BOSTON),
    imagePath: `o/items/${id}/original.jpg`,
    cutoutPath: `o/items/${id}/cutout.png`,
    name,
    category,
    subcategory: "Sub",
    colors: ["navy", "white", "red", "black"],
    formality: options.formality ?? 2,
    warmth: 3,
    fit: "regular",
    vibes: options.vibes ?? [],
    fabric: "cotton",
    fitNotes: options.fitNotes ?? null,
  });
}

function makeWardrobe() {
  const tee = styled("Tee", "top");
  const shirt = styled("Shirt", "top");
  const jeans = styled("Jeans", "bottom");
  const chinos = styled("Chinos", "bottom");
  const sneakers = styled("Sneakers", "shoes");
  const dress = styled("Dress", "full_body");
  const all = [tee, shirt, jeans, chinos, sneakers, dress];
  const pool = (context: StyleContext = makeStyleContext()) =>
    new CandidatePool({
      items: all,
      stats: new Map(),
      today: TEST_TODAY,
      context,
      timeZone: BOSTON,
    });
  return { tee, shirt, jeans, chinos, sneakers, dress, all, pool };
}

describe("Stylist wire format", () => {
  const wardrobe = makeWardrobe();

  it("the request matches the contract", () => {
    const context = makeStyleContext({
      occasion: "date",
      request: "  smart casual ",
      comfort: true,
      rediscover: true,
      pinned: wardrobe.jeans.id,
      weather: {
        lowC: 6.04,
        highC: 11.26,
        wet: true,
        windy: false,
        wetFrom: null,
        summary: "6–11° · rain",
      },
    });
    const request = makeStyleRequest({
      mode: "outfits",
      count: 9,
      pool: wardrobe.pool(context),
      profile: { heightCm: 183, notes: [" Long torso ", " "], basePhotoPaths: [] },
    });
    const body = object(encodeStyleRequest(request));
    expect(new Set(Object.keys(body))).toEqual(
      new Set(["mode", "count", "context", "profile", "candidates", "image"]),
    );
    expect(body["mode"]).toBe("outfits");
    expect(body["count"], "capped").toBe(5);
    expect(body).toHaveProperty("image", null);

    const ctx = body["context"] as Record<string, unknown>;
    expect(ctx["occasion"]).toBe("date");
    expect(ctx["request"]).toBe("smart casual");
    expect(ctx["formality"]).toEqual({ min: 2, max: 4 });
    expect(ctx["comfort"]).toBe(true);
    expect(ctx["rediscover"]).toBe(true);
    const pinnedRef = ctx["pinned"] as string;
    expect(request.refs.get(pinnedRef)).toBe(wardrobe.jeans.id);
    const weather = ctx["weather"] as Record<string, unknown>;
    expect(weather["low_c"]).toBe(6);
    expect(weather["high_c"]).toBe(11.3);
    expect(weather["wet"]).toBe(true);

    const profile = body["profile"] as Record<string, unknown>;
    expect(profile["height_cm"]).toBe(183);
    expect(profile["notes"]).toEqual(["Long torso"]);

    const candidates = body["candidates"] as Record<string, unknown>[];
    expect(candidates).toHaveLength(wardrobe.all.length);
    expect(candidates.map((candidate) => candidate["ref"])).toEqual([
      "c1",
      "c2",
      "c3",
      "c4",
      "c5",
      "c6",
    ]);
    const first = candidates[0] ?? {};
    expect(new Set(Object.keys(first))).toEqual(
      new Set([
        "ref",
        "slot",
        "name",
        "subcategory",
        "colors",
        "pattern",
        "formality",
        "warmth",
        "fit",
        "vibe",
        "fabric",
        "fit_notes",
        "idle_days",
      ]),
    );
    expect(first["colors"], "at most three colors").toHaveLength(3);
    expect(first["idle_days"]).toBe(100);
  });

  it("inspo asks for one look and carries the photo", () => {
    const request = makeStyleRequest({
      mode: "inspo",
      count: 3,
      pool: wardrobe.pool(makeStyleContext({ rediscover: true })),
      profile: EMPTY_FIT_PROFILE,
      image: new Uint8Array([0xff, 0xd8, 0xff]),
    });
    const body = object(encodeStyleRequest(request));
    expect(body["count"]).toBe(1);
    expect((body["context"] as Record<string, unknown>)["rediscover"]).toBe(false);
    expect(body["image"]).toEqual({ mime_type: "image/jpeg", data: "/9j/" });
  });

  it("a huge closet is trimmed but keeps the pinned piece", () => {
    const items: Item[] = [];
    for (let index = 0; index < 260; index += 1) items.push(styled(`Tee ${String(index)}`, "top"));
    for (let index = 0; index < 10; index += 1) {
      items.push(styled(`Jeans ${String(index)}`, "bottom"));
    }
    const pinned = items[3];
    if (pinned === undefined) throw new Error("unreachable");
    const pool = new CandidatePool({
      items,
      stats: new Map(),
      today: TEST_TODAY,
      context: makeStyleContext({ pinned: pinned.id }),
      timeZone: BOSTON,
    });
    const request = makeStyleRequest({
      mode: "outfits",
      count: 3,
      pool,
      profile: EMPTY_FIT_PROFILE,
    });
    expect(request.candidates.length).toBeLessThanOrEqual(MAX_STYLE_CANDIDATES);
    expect([...request.refs.values()]).toContain(pinned.id);
    expect(request.candidates.some((candidate) => candidate.slot === "bottom")).toBe(true);
    expect(request.refs.size).toBe(request.candidates.length);
  });

  it("fit notes are trimmed and blank ones dropped", () => {
    const blank = candidateWire("c1", styled("A", "top", { fitNotes: "   " }), -4);
    expect(blank.fitNotes).toBeNull();
    expect(blank.idleDays).toBe(0);
    const long = candidateWire("c2", styled("B", "top", { fitNotes: "x".repeat(400) }), 1);
    expect(long.fitNotes?.length).toBe(300);
  });

  // MARK: Reading the answer

  function request(
    context: StyleContext = makeStyleContext(),
    mode: StyleMode = "outfits",
  ): [StyleRequest, LocalStylist] {
    const pool = wardrobe.pool(context);
    return [
      makeStyleRequest({ mode, count: 3, pool, profile: EMPTY_FIT_PROFILE }),
      new LocalStylist(pool),
    ];
  }

  function ref(item: Item, request: StyleRequest): string {
    for (const [key, id] of request.refs) if (id === item.id) return key;
    throw new Error(`${item.name} was not sent`);
  }

  function outfit(pieces: Record<string, string>, name: string, reason = "Because.") {
    return { pieces, name, reason };
  }

  function response(
    outfits: readonly unknown[],
    rest: Record<string, unknown> = {},
  ): StyleResponse {
    return decodeStyleResponse(JSON.parse(JSON.stringify({ ...rest, outfits })));
  }

  it("keeps valid outfits and drops the rest", () => {
    const [sent, stylist] = request();
    const tag = (item: Item) => ref(item, sent);
    const basics = {
      top: tag(wardrobe.tee),
      bottom: tag(wardrobe.jeans),
      shoes: tag(wardrobe.sneakers),
    };
    const dress = { full_body: tag(wardrobe.dress), shoes: tag(wardrobe.sneakers) };
    const answer = response(
      [
        outfit(basics, "Easy", "Clean basics."),
        outfit(
          { top: tag(wardrobe.jeans), bottom: tag(wardrobe.chinos), shoes: tag(wardrobe.sneakers) },
          "Wrong slot",
        ),
        outfit(
          { top: "c99", bottom: tag(wardrobe.chinos), shoes: tag(wardrobe.sneakers) },
          "Unknown ref",
        ),
        outfit({ top: tag(wardrobe.shirt), bottom: tag(wardrobe.chinos) }, "No shoes"),
        outfit(
          { top: tag(wardrobe.shirt), bottom: tag(wardrobe.shirt), shoes: tag(wardrobe.sneakers) },
          "Used twice",
        ),
        outfit(basics, "Again", "Same set."),
        outfit(dress, "  ", "Blank name."),
        outfit(
          { top: tag(wardrobe.shirt), bottom: tag(wardrobe.chinos), hat: tag(wardrobe.tee) },
          "Bad key",
        ),
        outfit(dress, "One and done", "y".repeat(200)),
      ],
      {
        read_as: { formality: { min: 2, max: 3 }, vibe: ["minimal", "cottagecore"] },
        missing: [],
        model: "gemini-test",
      },
    );
    expect(answer.readAs?.vibes, "unknown vibes are skipped").toEqual(["minimal"]);
    const formality = answer.readAs?.formality ?? null;
    expect(formality === null ? null : formalityBoundsRange(formality)).toEqual({ min: 2, max: 3 });

    const looks = looksFromStyleResponse(sent, answer, stylist);
    expect(new Set(looks.map((look) => look.name))).toEqual(new Set(["Easy", "One and done"]));
    expect(looks.every((look) => look.source === "stylist")).toBe(true);
    const scores = looks.map((look) => look.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    const kept = looks.find((look) => look.name === "One and done");
    expect(kept?.reason.length).toBe(160);
    expect(kept?.look.full_body).toBe(wardrobe.dress.id);
  });

  it("respects pinned and inspo rules", () => {
    const [pinnedRequest, pinnedStylist] = request(
      makeStyleContext({ pinned: wardrobe.chinos.id }),
    );
    const tag = (item: Item) => ref(item, pinnedRequest);
    const answer = response([
      outfit(
        { top: tag(wardrobe.tee), bottom: tag(wardrobe.jeans), shoes: tag(wardrobe.sneakers) },
        "A",
      ),
      outfit(
        { top: tag(wardrobe.tee), bottom: tag(wardrobe.chinos), shoes: tag(wardrobe.sneakers) },
        "B",
      ),
    ]);
    expect(
      looksFromStyleResponse(pinnedRequest, answer, pinnedStylist).map((look) => look.name),
    ).toEqual(["B"]);

    const [inspo, inspoStylist] = request(makeStyleContext(), "inspo");
    const match = response(
      [
        outfit(
          { top: ref(wardrobe.shirt, inspo), bottom: ref(wardrobe.jeans, inspo) },
          "Close match",
        ),
      ],
      {
        read_as: null,
        missing: [
          { slot: "shoes", description: "White leather low-tops" },
          { slot: "cape", description: "A cape" },
        ],
      },
    );
    expect(
      looksFromStyleResponse(inspo, match, inspoStylist).map((look) => look.name),
      "shoes are optional",
    ).toEqual(["Close match"]);
    expect(match.missing.map((piece) => piece.slot)).toEqual(["shoes", null]);
    expect(match.readAs).toBeNull();
  });

  it("styled looks survive a round trip", () => {
    const look: StyledLook = {
      look: makeLook({ top: wardrobe.tee.id, bottom: wardrobe.jeans.id }),
      name: "Easy",
      reason: "Basics.",
      source: "local",
      score: 0.8,
    };
    const data = JSON.stringify(encodeStyledLook(look));
    expect(decodeStyledLook(JSON.parse(data))).toEqual(look);
  });
});

describe("Fit check wire format", () => {
  const knit = styled("Crewneck", "top");
  const trousers = styled("Trousers", "bottom");

  it("the request carries photo, pieces and occasion", () => {
    const request = makeFitCheckRequest({
      photo: new Uint8Array([0xff, 0xd8]),
      pieces: [knit, trousers],
      profile: { heightCm: 183, notes: ["Long torso"], basePhotoPaths: [] },
      occasion: "date",
    });
    const body = object(encodeFitCheckRequest(request));
    expect(new Set(Object.keys(body))).toEqual(new Set(["image", "pieces", "profile", "occasion"]));
    expect(body["occasion"]).toBe("date");
    expect((body["pieces"] as Record<string, unknown>[]).map((piece) => piece["ref"])).toEqual([
      "c1",
      "c2",
    ]);
    expect(request.refs).toEqual(
      new Map<string, Uuid>([
        ["c1", knit.id],
        ["c2", trousers.id],
      ]),
    );
  });

  it("at most eight pieces", () => {
    const many = Array.from({ length: 12 }, (_, index) => styled(`P${String(index)}`, "accessory"));
    const request = makeFitCheckRequest({
      photo: new Uint8Array(),
      pieces: many,
      profile: EMPTY_FIT_PROFILE,
      occasion: null,
    });
    expect(request.pieces).toHaveLength(FIT_CHECK_MAX_PIECES);
  });

  it("reads the contract example", () => {
    const request = makeFitCheckRequest({
      photo: new Uint8Array(),
      pieces: [knit, trousers],
      profile: EMPTY_FIT_PROFILE,
      occasion: "date",
    });
    const answer = decodeFitCheckResponse(
      JSON.parse(`{
        "verdict": "adjust",
        "headline": "Sharp, but the hem is fighting you",
        "points": [
          {"x": 0.46, "y": 0.58, "kind": "issue", "title": "Hem stops at the hip",
           "detail": "With a long torso the crewneck ends where the trousers start.",
           "fix": "Tuck the front.", "ref": "c1"},
          {"x": 1.4, "y": -0.2, "kind": "works", "title": "  ", "detail": "Dropped: blank title.", "fix": null, "ref": null},
          {"x": 0.5, "y": 0.3, "kind": "works", "title": "Shoulder seam sits right",
           "detail": "It lands on the shoulder bone.", "fix": "ignored on a works point", "ref": "c9"}
        ],
        "fit_notes": [
          {"ref": "c1", "note": "Crops short on me; tuck it"},
          {"ref": null, "note": "Long torso: favour high rise"},
          {"ref": "c7", "note": "Unknown piece"}
        ],
        "model": "gemini-test", "attempts": 1, "latency_ms": 3120
      }`),
    );
    const result = fitCheckResult(request, answer);
    expect(result.verdict).toBe("adjust");
    expect(result.headline).toBe("Sharp, but the hem is fighting you");
    expect(
      result.points.map((point) => point.number),
      "renumbered after the blank point is dropped",
    ).toEqual([1, 2]);
    expect(result.points[0]?.itemId).toBe(knit.id);
    expect(result.points[0]?.fix).toBe("Tuck the front.");
    expect(result.points[1]?.fix).toBeNull();
    expect(result.points[1]?.itemId, "unknown ref").toBeNull();
    expect(fitCheckIssues(result)).toHaveLength(1);
    expect(result.notes).toEqual([
      { itemId: knit.id, note: "Crops short on me; tuck it" },
      { itemId: null, note: "Long torso: favour high rise" },
    ]);
    expect(result.itemIds).toEqual([knit.id, trousers.id]);
    expect(result.occasion).toBe("date");
  });

  it("pins are clamped to the photo", () => {
    const point = makeFitPoint({
      number: 1,
      x: 1.4,
      y: -0.2,
      kind: "works",
      title: "t",
      detail: "d",
      fix: "f",
      itemId: null,
    });
    expect(point.x).toBe(1);
    expect(point.y).toBe(0);
    expect(point.fix).toBeNull();
  });

  it("the saved row has no photo and lowercase ids", () => {
    const owner = newId().toUpperCase();
    const body = object(
      encodeFitCheckInsert(owner, {
        verdict: "works",
        headline: "Clean",
        points: [
          makeFitPoint({
            number: 1,
            x: 0.5,
            y: 0.5,
            kind: "issue",
            title: "t",
            detail: "d",
            fix: "f",
            itemId: knit.id.toUpperCase(),
          }),
        ],
        notes: [],
        occasion: null,
        itemIds: [knit.id.toUpperCase()],
      }),
    );
    expect(new Set(Object.keys(body))).toEqual(
      new Set(["owner_id", "item_ids", "verdict", "headline", "points", "occasion"]),
    );
    expect(body["owner_id"]).toBe(owner.toLowerCase());
    expect(body["item_ids"]).toEqual([knit.id]);
    const points = body["points"] as Record<string, unknown>[];
    expect(points[0]?.["item_id"]).toBe(knit.id);
    expect(body).toHaveProperty("occasion", null);
  });
});
