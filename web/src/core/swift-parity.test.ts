// Cross-language parity: GuapoCore's own answers for fixed inputs, recorded by
// testdata/swift-parity (a tiny Swift package over GuapoCore; its main.swift
// says how to re-record), must come out of the TypeScript port exactly: the
// same random draws, hashes, layouts, looks, scores to the last bit, and copy.
//
// The ported Swift tests pin behavior with properties ("in-season first");
// this pins the numbers, so a drift in either language shows up here.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyClosetQuery, CLOSET_SORTS, makeClosetQuery } from "./closet/closet-query";
import { closetSummary } from "./closet/freshness";
import { flatLayPlacements } from "./flat-lay/flat-lay-layout";
import { OUTFIT_SLOTS } from "./flat-lay/outfit-slot";
import { lookItemIds, lookSetting } from "./looks/look";
import type { Look } from "./looks/look";
import { LookBuilder } from "./looks/look-builder";
import type { Item } from "./models/item";
import { placeholderAspectRatio, sampleCloset, SIGNATURE_LOOK } from "./samples/sample-closet";
import { CandidatePool } from "./styling/candidate-pool";
import { LocalStylist } from "./styling/local-stylist";
import { duration, lookName, lookReason, spelled } from "./styling/look-copy";
import { dressCodeFormality } from "./styling/occasion";
import { favoredVibes, makeStyleContext } from "./styling/style-context";
import type { StyleContext } from "./styling/style-context";
import {
  decodeStyleResponse,
  looksFromStyleResponse,
  makeStyleRequest,
} from "./styling/style-wire";
import {
  combinedHash,
  fnv1a,
  randomDouble,
  randomDoubleClosed,
  SeededGenerator,
} from "./support/stable-random";
import type { RandomNumberGenerator } from "./support/stable-random";
import { VIBES } from "./taxonomy/taxonomy";
import {
  cropped,
  levelAngle,
  measureBackdrop,
  opaqueBounds,
  runsOffPhoto,
  touchUp,
} from "./images/touch-up";
import { BOSTON, REPOSITORY_ROOT, TEST_TODAY, weather } from "./test-support";

// MARK: The recording

type LookJson = Readonly<Record<string, string>>;

interface PlacementJson {
  readonly id: string;
  readonly pieceID: string;
  readonly slot: string;
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
  readonly rotation: number;
  readonly z: number;
}

interface StylistJson {
  readonly relaxed: readonly string[];
  readonly candidates: readonly string[];
  readonly looks: readonly { readonly look: LookJson; readonly score: number }[];
  readonly styled: readonly {
    readonly look: LookJson;
    readonly name: string;
    readonly reason: string;
    readonly score: number;
  }[];
  readonly signatureScore: {
    readonly total: number;
    readonly dimensions: Readonly<Record<string, number>>;
  };
  readonly swaps: readonly {
    readonly slot: string;
    readonly options: readonly {
      readonly name: string;
      readonly score: number;
      readonly highlights: readonly string[];
    }[];
  }[];
  readonly layer: string | null;
  readonly layerWithCoat: string | null;
  readonly signatureReason: string;
  readonly signatureName: string;
}

interface Recording {
  readonly rng: Readonly<
    Record<
      string,
      {
        readonly raw: readonly string[];
        readonly halfOpen: readonly number[];
        readonly scaled: readonly number[];
        readonly closed: readonly number[];
        readonly closedWide: readonly number[];
        readonly after: string;
      }
    >
  >;
  readonly longRuns: {
    readonly closed: readonly number[];
    readonly closedAfter: string;
    readonly open: readonly number[];
    readonly openAfter: string;
  };
  readonly fnv1a: Readonly<Record<string, string>>;
  readonly flatLay: Readonly<
    Record<"signature" | "boots" | "bootsPlain", readonly PlacementJson[]>
  >;
  readonly lookBuilder: {
    readonly suggestions: readonly LookJson[];
    readonly singles: readonly (string | null)[];
    readonly candidates: Readonly<Record<string, readonly string[]>>;
  };
  readonly stylist: Readonly<Record<string, StylistJson>>;
  readonly wire: Readonly<
    Record<
      "outfits" | "inspo",
      readonly { readonly look: LookJson; readonly name: string; readonly score: number }[]
    >
  >;
  readonly durations: readonly string[];
  readonly spelled: readonly string[];
  readonly phrases: readonly {
    readonly text: string;
    readonly formality: readonly [number, number] | null;
    readonly vibes: readonly string[];
  }[];
  readonly closet: Readonly<Record<string, readonly string[]>>;
  readonly summary: readonly number[];
  readonly sampleCreatedAt: readonly number[];
  readonly touchUp: Readonly<Record<"wall" | "floor", TouchUpJson>> & {
    readonly levelAngle: Readonly<Record<SceneKind, number>>;
    readonly bounds: readonly [number, number, number, number];
    readonly runsOff: { readonly whole: boolean; readonly cropped: boolean };
  };
}

interface TouchUpJson {
  readonly gains: readonly number[];
  readonly exposure: number;
  /** Every fifth pixel's colour of the touched-up scene, base64. */
  readonly pixels: string;
}

const swift = JSON.parse(
  readFileSync(new URL("./testdata/swift-parity.json", import.meta.url), "utf8"),
) as Recording;

// MARK: The same inputs the recorder used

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

const builder = new LookBuilder(snapshot.items, snapshot.stats, TEST_TODAY, BOSTON);
const ratios = new Map(
  snapshot.items.map((item) => [item.id, placeholderAspectRatio(item.category)]),
);

function hex(value: bigint): string {
  return value.toString(16);
}

function draws(count: number, draw: () => number): number[] {
  return Array.from({ length: count }, draw);
}

function placements(look: Look, jitter = true): PlacementJson[] {
  return flatLayPlacements(builder.flatLayPieces(look, ratios), { jitter }).map((placement) => ({
    // Swift draws ids from `uuidString`, which is uppercase.
    id: placement.id.toUpperCase(),
    pieceID: placement.pieceId,
    slot: placement.slot,
    cx: placement.center.x,
    cy: placement.center.y,
    w: placement.size.x,
    h: placement.size.y,
    rotation: placement.rotationDegrees,
    z: placement.zIndex,
  }));
}

const rainyDay = weather(6, 11, true);

const CONTEXTS: Readonly<Record<string, StyleContext>> = {
  plain: makeStyleContext(),
  date: makeStyleContext({
    occasion: "date",
    request: "nothing too dressy, a bit minimal",
    rediscover: true,
    pinned: named("Long charcoal coat").id,
    weather: rainyDay,
  }),
  work: makeStyleContext({
    occasion: "work",
    request: "smart casual",
    comfort: true,
    weather: weather(12, 18),
  }),
  hot: makeStyleContext({
    occasion: "going_out",
    request: "streetwear, y2k",
    weather: weather(24, 31),
  }),
  gym: makeStyleContext({ occasion: "gym" }),
  pinTop: makeStyleContext({
    occasion: "family_dinner",
    pinned: named("Navy overshirt").id,
    weather: weather(2, 5, false, true),
  }),
};

// MARK: Tests

describe("Swift parity: random numbers and hashing", () => {
  it.each(Object.keys(swift.rng))("SplitMix64 and Double.random from seed %s", (seed) => {
    const expected = swift.rng[seed];
    const raw = new SeededGenerator(BigInt(seed));
    const generator: RandomNumberGenerator = new SeededGenerator(BigInt(seed));
    expect({
      raw: Array.from({ length: 5 }, () => hex(raw.next())),
      halfOpen: draws(5, () => randomDouble(generator, 0, 1)),
      scaled: draws(5, () => randomDouble(generator, 0, 37.5)),
      closed: draws(5, () => randomDoubleClosed(generator, -0.012, 0.012)),
      closedWide: draws(5, () => randomDoubleClosed(generator, -1.5, 1.5)),
      after: hex(generator.next()),
    }).toEqual(expected);
  });

  it("long runs stay in step", () => {
    const closedGenerator = new SeededGenerator(99);
    const closed: number[] = [];
    for (let index = 0; index < 20_000; index += 1) {
      const value = randomDoubleClosed(closedGenerator, -0.012, 0.012);
      if (index % 500 === 0 || index === 19_999) closed.push(value);
    }
    const openGenerator = new SeededGenerator(98);
    const open: number[] = [];
    for (let index = 0; index < 20_000; index += 1) {
      const value = randomDouble(openGenerator, 0, 123.25);
      if (index % 500 === 0 || index === 19_999) open.push(value);
    }
    expect({
      closed,
      closedAfter: hex(closedGenerator.next()),
      open,
      openAfter: hex(openGenerator.next()),
    }).toEqual(swift.longRuns);
  });

  it("FNV-1a matches, including non-ASCII text and id lists", () => {
    expect({
      empty: hex(fnv1a("")),
      hello: hex(fnv1a("hello")),
      creme: hex(fnv1a("Crème brûlée 👟")),
      combined: hex(combinedHash(snapshot.items.map((item) => item.id))),
      combinedSignature: hex(combinedHash(lookItemIds(SIGNATURE_LOOK))),
    }).toEqual(swift.fnv1a);
  });
});

describe("Swift parity: flat lay", () => {
  const bootsLook: Look = {
    top: named("Oatmeal crewneck").id,
    bottom: named("Olive cargos").id,
    shoes: named("Suede boots").id,
    accessory: named("Grey ribbed beanie").id,
  };

  it("the signature look lays out identically, jitter included", () => {
    expect(placements(SIGNATURE_LOOK)).toEqual(swift.flatLay.signature);
  });

  it("a single shoe drawn as a pair lays out identically", () => {
    expect(placements(bootsLook)).toEqual(swift.flatLay.boots);
    expect(placements(bootsLook, false)).toEqual(swift.flatLay.bootsPlain);
  });
});

describe("Swift parity: look builder", () => {
  it("candidates come in the same order", () => {
    expect(
      Object.fromEntries(
        OUTFIT_SLOTS.map((slot) => [slot, builder.candidates(slot).map((item) => item.name)]),
      ),
    ).toEqual(swift.lookBuilder.candidates);
  });

  it("seeded suggestions match draw for draw", () => {
    const suggestions: Look[] = [];
    const g7 = new SeededGenerator(7);
    for (let run = 0; run < 6; run += 1) suggestions.push(builder.suggest(g7));
    const g42 = new SeededGenerator(42);
    for (let run = 0; run < 6; run += 1)
      suggestions.push(builder.suggest(g42, { rediscover: true }));
    const g1 = new SeededGenerator(1);
    for (let run = 0; run < 6; run += 1) {
      suggestions.push(builder.suggest(g1, { includeOuterwear: false }));
    }
    expect(suggestions).toEqual(swift.lookBuilder.suggestions);

    const g9 = new SeededGenerator(9);
    const singles = OUTFIT_SLOTS.map((slot) => builder.suggestPiece(slot, g9)?.id ?? null);
    expect(singles).toEqual(swift.lookBuilder.singles);
  });
});

describe("Swift parity: local stylist", () => {
  it.each(Object.keys(CONTEXTS))("the %s context styles identically", (label) => {
    const context = CONTEXTS[label];
    const expected = swift.stylist[label];
    if (context === undefined || expected === undefined) throw new Error(`no ${label} context`);
    const built = pool(context);
    const stylist = new LocalStylist(built);
    const signatureItems = lookItemIds(SIGNATURE_LOOK).flatMap((id) => {
      const item = built.item(id);
      return item === undefined ? [] : [item];
    });

    const actual: StylistJson = {
      relaxed: [...built.relaxed].sort(),
      candidates: built.allCandidates.map((item) => item.name),
      looks: stylist.looks(3, new SeededGenerator(11)).map(({ look, score }) => ({ look, score })),
      styled: stylist
        .styledLooks(3, new SeededGenerator(11))
        .map(({ look, name, reason, score }) => ({ look, name, reason, score })),
      signatureScore: stylist.score(SIGNATURE_LOOK),
      swaps: OUTFIT_SLOTS.map((slot) => ({
        slot,
        options: stylist.swapOptions(slot, SIGNATURE_LOOK).map((option) => ({
          name: option.item.name,
          score: option.score,
          highlights: option.highlights,
        })),
      })),
      layer: stylist.layer(lookSetting(SIGNATURE_LOOK, null, "outerwear"))?.id ?? null,
      layerWithCoat: stylist.layer(SIGNATURE_LOOK)?.id ?? null,
      signatureReason: lookReason(stylist.pieces(SIGNATURE_LOOK), built),
      signatureName: lookName(signatureItems),
    };
    expect(actual).toEqual(expected);
  });

  it("the contract responses become the same ranked looks", () => {
    const golden = (name: string): unknown =>
      JSON.parse(
        readFileSync(
          `${REPOSITORY_ROOT}supabase/functions/_shared/testing/contract/${name}.response.json`,
          "utf8",
        ),
      );
    const outfitsContext = CONTEXTS["date"] ?? makeStyleContext();
    const outfits = looksFromStyleResponse(
      makeStyleRequest({
        mode: "outfits",
        count: 3,
        pool: pool(outfitsContext),
        profile: snapshot.fitProfile,
      }),
      decodeStyleResponse(golden("style-outfits")),
      new LocalStylist(pool(outfitsContext)),
    );
    const inspoContext = makeStyleContext({ occasion: "everyday", weather: rainyDay });
    const inspo = looksFromStyleResponse(
      makeStyleRequest({
        mode: "inspo",
        count: 1,
        pool: pool(inspoContext),
        profile: snapshot.fitProfile,
        image: new Uint8Array([1, 2, 3]),
      }),
      decodeStyleResponse(golden("style-inspo")),
      new LocalStylist(pool(inspoContext)),
    );
    const summary = ({ look, name, score }: { look: Look; name: string; score: number }) => ({
      look,
      name,
      score,
    });
    expect({ outfits: outfits.map(summary), inspo: inspo.map(summary) }).toEqual(swift.wire);
  });
});

describe("Swift parity: words", () => {
  it("durations read the same for every day count", () => {
    const days = [...Array.from({ length: 801 }, (_, index) => index), 3000, 5000, 40_000];
    expect(days.map(duration)).toEqual(swift.durations);
  });

  it("numbers are spelled the same", () => {
    const values = [...Array.from({ length: 17 }, (_, index) => index - 2), 1234, 1_234_567];
    expect(values.map(spelled)).toEqual(swift.spelled);
  });

  it("dress codes and vibes are read the same", () => {
    expect(
      swift.phrases.map(({ text }) => {
        const formality = dressCodeFormality(text);
        const vibes = favoredVibes(makeStyleContext({ occasion: "everyday", request: text }));
        return {
          text,
          formality: formality === null ? null : [formality.min, formality.max],
          vibes: VIBES.filter((vibe) => vibes.has(vibe)),
        };
      }),
    ).toEqual(swift.phrases);
  });
});

describe("Swift parity: closet", () => {
  it("every sort orders the sample closet the same", () => {
    expect(
      Object.fromEntries(
        CLOSET_SORTS.map((sort) => [
          sort,
          applyClosetQuery(
            makeClosetQuery({ sort }),
            snapshot.items,
            snapshot.stats,
            TEST_TODAY,
            BOSTON,
          ).map((item) => item.name),
        ]),
      ),
    ).toEqual(swift.closet);
  });

  it("the summary and the sample timestamps match", () => {
    const summary = closetSummary(snapshot.items, snapshot.stats, TEST_TODAY, BOSTON);
    expect([
      summary.pieceCount,
      summary.wornThisMonth,
      summary.waitingTheirTurn,
      summary.inTheWash,
    ]).toEqual(swift.summary);
    expect(snapshot.items.map((item) => item.createdAt / 1000)).toEqual(swift.sampleCreatedAt);
  });
});

// MARK: Touch-up

type SceneKind = "wall" | "floor" | "leaning";

/**
 * The recorder's synthetic shirt photo, twin of touchUpScene in main.swift:
 * integer arithmetic only (every division is of positive numbers, so
 * Math.floor matches Swift's), so both languages start from the same bytes.
 */
function touchUpScene(kind: SceneKind, width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const div = (numerator: number, denominator: number) => Math.floor(numerator / denominator);
  const center = div(width, 2);
  const middle = div(height, 2);
  const isPiece = (column: number, row: number): boolean => {
    if (column < 0 || column >= width) return false;
    let x = column;
    let y = row;
    if (kind === "leaning") {
      const [across, down] = [column - center, row - middle];
      x = center + div(across * 60 + down * 11 + 61000, 61) - 1000;
      y = middle + div(down * 60 - across * 11 + 61000, 61) - 1000;
    }
    const offset = Math.abs(x - center);
    const shoulders = div(height, 4);
    if (y < shoulders || y >= div(height * 7, 8)) return false;
    return (
      offset <= div(width, 5) || (y < shoulders + div(height, 6) && offset <= div(width * 2, 5))
    );
  };
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const noise = (column * 7 + row * 13 + ((column * row) % 11)) % 16;
      let pixel: number[];
      if (isPiece(column, row)) {
        if (kind === "floor") {
          pixel =
            row < div(height, 2)
              ? [228 + div(noise, 2), 226 + div(noise, 2), 222 + div(noise, 2), 255]
              : [30 + noise, 36 + noise, 64 + noise, 255];
        } else {
          const light = 120 - div(column * 50, width);
          const crease = (column + div(row, 2)) % 9 < 2 ? 18 : 0;
          pixel = [...[64, 96, 156].map((base) => div(base * light, 100) + noise - crease), 255];
        }
      } else {
        const alpha = isPiece(column - 1, row) || isPiece(column + 1, row) ? 96 : 0;
        if (kind === "floor") {
          pixel = [150 + noise, 96 + noise, 52 + noise, alpha];
        } else {
          const shade = div(row * 14, height);
          pixel = [...[236, 229, 212].map((base) => base - shade + div(noise, 2)), alpha];
        }
      }
      rgba.set(pixel, (row * width + column) * 4);
    }
  }
  return rgba;
}

function sampledColours(rgba: Uint8Array | Uint8ClampedArray): number[] {
  const colours: number[] = [];
  for (let pixel = 0; pixel < rgba.length / 4; pixel += 5) {
    colours.push(...rgba.subarray(pixel * 4, pixel * 4 + 3));
  }
  return colours;
}

describe("Swift parity: touch-up", () => {
  // pow, exp and log aren't correctly rounded, so V8's and Apple's can differ
  // in the last bit; that may move a colour by one step, never more.
  it.each(["wall", "floor"] as const)("the %s scene comes out the same", (kind) => {
    const recorded = swift.touchUp[kind];
    const scene = touchUpScene(kind, 96, 80);
    const backdrop = measureBackdrop(scene, 96, 80);
    backdrop.gains.forEach((gain, channel) => {
      expect(gain).toBeCloseTo(recorded.gains[channel] ?? NaN, 12);
    });
    expect(backdrop.exposure).toBeCloseTo(recorded.exposure, 12);

    const ours = sampledColours(touchUp(scene, 96, 80, backdrop));
    const theirs = Array.from(Buffer.from(recorded.pixels, "base64"));
    expect(ours).toHaveLength(theirs.length);
    const furthest = Math.max(
      ...ours.map((value, index) => Math.abs(value - (theirs[index] ?? 0))),
    );
    expect(furthest).toBeLessThanOrEqual(1);
  });

  it("straightening picks the same angles", () => {
    const angles = Object.fromEntries(
      (["wall", "floor", "leaning"] as const).map((kind) => [
        kind,
        levelAngle(touchUpScene(kind, 120, 100), 120, 100),
      ]),
    );
    expect(angles).toEqual(swift.touchUp.levelAngle);
  });

  it("cropping and the photo-edge check agree", () => {
    const scene = touchUpScene("wall", 96, 80);
    const bounds = opaqueBounds(scene, 96, 80);
    if (!bounds) throw new Error("The wall scene has no piece.");
    expect([bounds.x, bounds.y, bounds.width, bounds.height]).toEqual(swift.touchUp.bounds);
    const crop = cropped(scene, 96, 80, bounds);
    expect({
      whole: runsOffPhoto(scene, 96, 80),
      cropped: runsOffPhoto(crop, bounds.width, bounds.height),
    }).toEqual(swift.touchUp.runsOff);
  });
});
