import { describe, expect, it } from "vitest";
import { lookSetting, makeLook } from "../looks/look";
import type { IntRange } from "../taxonomy/taxonomy";
import {
  makeTestCloset,
  newId,
  piece,
  pool,
  TEST_TODAY,
  BOSTON,
  weather,
  wornMap,
} from "../test-support";
import { hourIn, startOfDay } from "../support/calendar-day";
import { SeededGenerator } from "../support/stable-random";
import { LocalStylist } from "./local-stylist";
import { dressCodeFormality } from "./occasion";
import {
  decodeForecast,
  decodePlaces,
  forecastUrl,
  placeLabel,
  placeSearchUrl,
} from "./open-meteo";
import { OutfitRubric } from "./outfit-rubric";
import type { OutfitPieces } from "./outfit-rubric";
import {
  contextFormality,
  favoredVibes,
  fitOf,
  fitPreferences,
  isRuledOut,
  makeStyleContext,
  MAX_REQUEST_LENGTH,
  NO_FIT_PREFERENCES,
  wantsComfort,
} from "./style-context";
import {
  callsForChange,
  layerWarmth,
  makeDayForecast,
  needsLayer,
  wakingHours,
  weatherBrief,
  weatherRangeLabel,
} from "./weather";
import type { HourlyForecast, WeatherBrief } from "./weather";

const HOUR_MS = 3_600_000;

function range(min: number, max: number): IntRange {
  return { min, max };
}

// MARK: - Occasion and dress code

describe("Dress code and context", () => {
  it.each([
    ["Cocktail attire", range(4, 5)],
    ["business casual office", range(3, 4)],
    ["smart casual dinner", range(2, 4)],
    ["BLACK TIE gala", range(5, 5)],
    ["something casual", range(1, 3)],
    ["a semi-formal wedding", range(4, 5)],
  ])("recognizes the dress code in %j", (text, bounds) => {
    expect(dressCodeFormality(text)).toEqual(bounds);
  });

  it.each([
    "informal",
    "nothing too dressy",
    "not formal at all",
    "old money but not try-hard",
    "",
  ])("ignores lookalikes and negations in %j", (text) => {
    expect(dressCodeFormality(text)).toBeNull();
  });

  it("a dress code overrides the occasion range", () => {
    expect(
      contextFormality(makeStyleContext({ occasion: "everyday", request: "cocktail" })),
    ).toEqual(range(4, 5));
    expect(contextFormality(makeStyleContext({ occasion: "interview" }))).toEqual(range(3, 5));
  });

  it("the request is trimmed and capped", () => {
    expect(makeStyleContext({ request: "   " }).request).toBeNull();
    expect(makeStyleContext({ request: "a".repeat(250) }).request?.length).toBe(MAX_REQUEST_LENGTH);
  });

  it("gym implies comfort and named vibes are favored", () => {
    expect(wantsComfort(makeStyleContext({ occasion: "gym" }))).toBe(true);
    expect(wantsComfort(makeStyleContext({ occasion: "date" }))).toBe(false);
    const vibes = favoredVibes(
      makeStyleContext({
        occasion: "everyday",
        request: "old money but relaxed, prepared for rain",
      }),
    );
    expect([...vibes]).toEqual(["old_money"]);
  });
});

// MARK: - Weather

describe("Weather", () => {
  const midnight = startOfDay(TEST_TODAY, BOSTON);

  function hour(
    clock: number,
    feels: number,
    options: { rain?: number; code?: number; wind?: number } = {},
  ): HourlyForecast {
    return {
      time: midnight + clock * HOUR_MS,
      temperatureC: feels + 1,
      apparentC: feels,
      precipitationProbability: options.rain ?? 0,
      weatherCode: options.code ?? 0,
      windKph: options.wind ?? 5,
    };
  }

  function brief(hours: readonly HourlyForecast[]): WeatherBrief {
    const result = weatherBrief(hours, BOSTON);
    if (result === null) throw new Error("expected a brief");
    return result;
  }

  it("the brief summarizes the feels-like range and when rain starts", () => {
    // Feels like 6° at 8 am warming to 11°, rain likely from 3 pm.
    const hours: HourlyForecast[] = [];
    for (let clock = 8; clock <= 22; clock += 1) {
      hours.push(
        hour(clock, clock < 15 ? 6 + (clock - 8) * 0.7 : 11, { rain: clock >= 15 ? 70 : 10 }),
      );
    }
    const result = brief(hours);
    expect(result.summary).toBe("6–11° · rain likely from 3 pm");
    expect(result.wet && !result.windy).toBe(true);
    expect(needsLayer(result)).toBe(true);
    expect(layerWarmth(result)).toEqual(range(4, 5));
  });

  it("a steady day shows one temperature", () => {
    // 10.6° and 11.4° both round to 11: "11–11°" would read as a typo.
    const result = brief([hour(16, 10.6), hour(17, 11.4)]);
    expect(result.summary).toBe("11°");
    expect(weatherRangeLabel(result)).toBe("11°");
    expect(weatherRangeLabel(brief([hour(9, 6), hour(15, 11)]))).toBe("6–11°");
  });

  it("snow and wind are named", () => {
    const result = brief([hour(9, -3, { code: 73, wind: 35 })]);
    expect(result.summary).toBe("-3° · snow likely · windy");
    expect(layerWarmth(result)).toEqual(range(4, 5));
  });

  it("waking hours start now and stop at ten", () => {
    const allDay = Array.from({ length: 24 }, (_, clock) => hour(clock, 10));
    const forecast = makeDayForecast(null, allDay, Date.now());
    const now = midnight + 13.5 * HOUR_MS;
    const hours = wakingHours(forecast, TEST_TODAY, now, BOSTON).map((entry) =>
      hourIn(entry.time, BOSTON),
    );
    expect(hours).toEqual([13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
    const late = midnight + 23.5 * HOUR_MS;
    expect(
      wakingHours(forecast, TEST_TODAY, late, BOSTON),
      "falls back to the whole day",
    ).toHaveLength(24);
  });

  it("a turn in the weather is called out", () => {
    const morning = weather(16, 20);
    expect(callsForChange(weather(11, 18), morning)).toBe(true);
    expect(callsForChange(weather(16, 20, true), morning)).toBe(true);
    expect(callsForChange(weather(15, 21), morning)).toBe(false);
  });

  it("the Open-Meteo URL rounds coordinates", () => {
    const url = new URL(forecastUrl(42.360_123, -71.058_987));
    expect(url.searchParams.get("latitude")).toBe("42.36");
    expect(url.searchParams.get("longitude")).toBe("-71.06");
    expect(placeSearchUrl(" b ")).toBeNull();
  });

  it("decodes a forecast, skipping missing readings", () => {
    const forecast = decodeForecast(
      JSON.parse(`{"hourly": {
        "time": [1796648400, 1796652000, 1796655600],
        "temperature_2m": [4.2, null, 6.0],
        "apparent_temperature": [1.5, 2.0, null],
        "precipitation_probability": [10, 20, null],
        "weather_code": [3, 61, 63],
        "wind_speed_10m": [12.0, 14.0, 31.0]
      }}`) as unknown,
      "Boston",
      Date.now(),
    );
    expect(forecast.hours).toHaveLength(2);
    expect(forecast.hours[0]?.apparentC).toBe(1.5);
    expect(forecast.hours[1]?.apparentC, "falls back to the air temperature").toBe(6.0);
    expect(forecast.hours[1]?.precipitationProbability).toBe(0);
    expect(forecast.place).toBe("Boston");
    // Beyond the Swift test: Open-Meteo's unix seconds become milliseconds.
    expect(forecast.hours[0]?.time).toBe(1_796_648_400_000);
  });

  it("decodes places", () => {
    const places = decodePlaces({
      results: [
        {
          name: "Boston",
          latitude: 42.36,
          longitude: -71.06,
          country: "United States",
          admin1: "Massachusetts",
        },
      ],
    });
    expect(places.map(placeLabel)).toEqual(["Boston, Massachusetts"]);
    expect(decodePlaces({})).toEqual([]);
  });

  // Beyond the Swift suite: the place search URL is percent-encoded the way
  // Open-Meteo expects, including "+", which Swift's URLComponents leaves raw
  // (so the server reads "1+1" as "1 1").

  it("the place search URL encodes reserved characters", () => {
    const url = placeSearchUrl("  São Paulo+1 ");
    expect(url).not.toBeNull();
    expect(url).toContain("name=S%C3%A3o%20Paulo%2B1&");
    expect(new URL(url ?? "").searchParams.get("name")).toBe("São Paulo+1");
  });
});

// MARK: - Fit notes

describe("Fit notes", () => {
  it("a long torso marks down tops that run short", () => {
    const preferences = fitPreferences({
      heightCm: 188,
      notes: ["Long torso"],
      basePhotoPaths: [],
    });
    const cropped = piece("Boxy tee", "top", { fit: "cropped" });
    const ridesUp = piece("Knit", "top", { fitNotes: "Rides up when I reach" });
    const fine = piece("Oxford", "top");
    expect(fitOf(preferences, cropped).factor).toBe(0.45);
    expect(fitOf(preferences, cropped).reason).toBe("Runs short with a long torso");
    expect(fitOf(preferences, ridesUp).factor).toBe(0.45);
    expect(fitOf(preferences, fine).factor).toBe(1);
  });

  it("notes can rule a piece out", () => {
    expect(
      isRuledOut(piece("Old suit", "full_body", { fitNotes: "Too small since last year" })),
    ).toBe(true);
    expect(isRuledOut(piece("Suit", "full_body", { fitNotes: "Size up next time" }))).toBe(false);
  });
});

// MARK: - Candidate pool

describe("Candidate pool", () => {
  it("drops laundry and ruled-out pieces but keeps the pinned one", () => {
    const closet = makeTestCloset();
    const dirty = piece("Dirty tee", "top", { status: "laundry" });
    const tight = piece("Tight jeans", "bottom", { fitNotes: "Doesn't fit anymore" });
    const pinnedDirty = piece("Favourite shirt", "top", { status: "laundry" });
    const built = pool([...closet.all, dirty, tight, pinnedDirty], {
      context: makeStyleContext({ pinned: pinnedDirty.id }),
    });
    const ids = new Set(built.allCandidates.map((item) => item.id));
    expect(ids.has(dirty.id)).toBe(false);
    expect(ids.has(tight.id)).toBe(false);
    expect(ids.has(pinnedDirty.id), "you asked for it").toBe(true);
  });

  it("a hot day drops coats and heavy knits", () => {
    const closet = makeTestCloset();
    const sandals = piece("Sandals", "shoes", { sub: "Sandals", formality: 1 });
    const built = pool([...closet.all, sandals], {
      context: makeStyleContext({ weather: weather(24, 31) }),
    });
    const ids = new Set(built.allCandidates.map((item) => item.id));
    expect(built.candidates("outerwear")).toEqual([]);
    expect(ids.has(closet.knit.id)).toBe(false);
    expect(ids.has(sandals.id)).toBe(true);
    expect(built.relaxed.size).toBe(0);
  });

  it("a cold wet day drops sandals and shorts", () => {
    const closet = makeTestCloset();
    const sandals = piece("Sandals", "shoes", { sub: "Sandals", formality: 1 });
    const shorts = piece("Shorts", "bottom", { sub: "Shorts", formality: 1 });
    const built = pool([...closet.all, sandals, shorts], {
      context: makeStyleContext({ weather: weather(4, 9, true) }),
    });
    const ids = new Set(built.allCandidates.map((item) => item.id));
    expect(ids.has(sandals.id)).toBe(false);
    expect(ids.has(shorts.id)).toBe(false);
    expect(ids.has(closet.coat.id)).toBe(true);
  });

  it("an interview keeps bases in range and shoes within a step", () => {
    const closet = makeTestCloset();
    const built = pool(closet.all, { context: makeStyleContext({ occasion: "interview" }) });
    const ids = new Set(built.allCandidates.map((item) => item.id));
    expect(ids.has(closet.tee.id), "formality 1 top").toBe(false);
    expect(ids.has(closet.jeans.id), "formality 2 bottom").toBe(false);
    expect(ids.has(closet.oxford.id)).toBe(true);
    expect(ids.has(closet.sneakers.id), "shoes may sit one step below").toBe(true);
  });

  it("relaxes weather before giving up", () => {
    const sweater = piece("Chunky sweater", "top", { warmth: 5 });
    const jeans = piece("Jeans", "bottom");
    const built = pool([sweater, jeans], {
      context: makeStyleContext({ weather: weather(25, 32) }),
    });
    expect([...built.relaxed]).toEqual(["weather"]);
    expect(built.canMakeLook).toBe(true);
  });

  it("no forecast falls back to season tags", () => {
    const summerOnly = piece("Linen shirt", "top", { seasons: ["summer"] });
    const anySeason = piece("Tee", "top");
    const built = pool([summerOnly, anySeason, piece("Jeans", "bottom")]);
    expect(
      built.candidates("top").map((item) => item.id),
      "December is winter",
    ).toEqual([anySeason.id]);
  });

  it("the longest waiting comes first", () => {
    const closet = makeTestCloset();
    const built = pool([closet.tee, closet.oxford, closet.knit, closet.jeans], {
      worn: new Map([
        [closet.tee.id, 2],
        [closet.oxford.id, 60],
        [closet.knit.id, 10],
      ]),
    });
    expect(built.candidates("top").map((item) => item.id)).toEqual([
      closet.oxford.id,
      closet.tee.id,
    ]);
    expect(
      built.candidates("layer").map((item) => item.id),
      "the crewneck goes over a top",
    ).toEqual([closet.knit.id]);
    expect(built.hasStalePieces).toBe(true);
  });
});

// MARK: - Rubric

describe("Outfit rubric", () => {
  const rubric = new OutfitRubric(makeStyleContext(), NO_FIT_PREFERENCES, new Map());

  it("wide legs want a cropped top, not a slim one", () => {
    const wide = piece("Wide trousers", "bottom", { sub: "Wide-leg trousers" });
    const cropped = piece("Boxy tee", "top", { fit: "cropped" });
    const slim = piece("Fitted tee", "top", { fit: "slim" });
    expect(rubric.silhouette({ top: cropped, bottom: wide })).toBeGreaterThan(
      rubric.silhouette({ top: slim, bottom: wide }),
    );
    const oversized = piece("Big hoodie", "top", { fit: "oversized" });
    const skinny = piece("Skinny jeans", "bottom", { fit: "slim" });
    expect(rubric.silhouette({ top: oversized, bottom: skinny })).toBeLessThan(0.5);
  });

  it("one accent on a neutral base beats three accents", () => {
    const calm: OutfitPieces = {
      top: piece("Rust knit", "top", { colors: ["rust"] }),
      bottom: piece("Black trousers", "bottom", { colors: ["black"] }),
      shoes: piece("White sneakers", "shoes", { colors: ["white"] }),
    };
    const loud: OutfitPieces = {
      top: piece("Red tee", "top", { colors: ["red"] }),
      bottom: piece("Blue trousers", "bottom", { colors: ["blue"] }),
      shoes: piece("Yellow sneakers", "shoes", { colors: ["yellow"] }),
    };
    expect(rubric.color(calm)).toBeGreaterThan(rubric.color(loud));
  });

  it("formality stays within a step", () => {
    const work = new OutfitRubric(
      makeStyleContext({ occasion: "work" }),
      NO_FIT_PREFERENCES,
      new Map(),
    );
    const close: OutfitPieces = {
      top: piece("Oxford", "top", { formality: 3 }),
      bottom: piece("Chinos", "bottom", { formality: 3 }),
      shoes: piece("Loafers", "shoes", { formality: 4 }),
    };
    const clash: OutfitPieces = {
      top: piece("Gym tank", "top", { formality: 1 }),
      bottom: piece("Suit trousers", "bottom", { formality: 5 }),
      shoes: piece("Slides", "shoes", { formality: 1 }),
    };
    expect(work.formality(close)).toBeGreaterThan(0.9);
    expect(work.formality(clash)).toBeLessThan(0.3);
  });

  it("shared vibes cohere", () => {
    const together: OutfitPieces = {
      top: piece("Oxford", "top", { vibes: ["prep"] }),
      shoes: piece("Loafers", "shoes", { vibes: ["prep", "old_money"] }),
    };
    const apart: OutfitPieces = {
      top: piece("Oxford", "top", { vibes: ["prep"] }),
      shoes: piece("Combat boots", "shoes", { vibes: ["grunge"] }),
    };
    expect(rubric.cohesion(together)).toBe(1);
    expect(rubric.cohesion(apart)).toBeLessThan(0.5);
  });

  it("mixed surfaces beat one surface head to toe", () => {
    const mixed: OutfitPieces = {
      top: piece("Knit", "top", { fabric: "merino wool" }),
      bottom: piece("Jeans", "bottom", { fabric: "denim" }),
    };
    const canadianTuxedo: OutfitPieces = {
      top: piece("Denim shirt", "top", { fabric: "denim" }),
      bottom: piece("Jeans", "bottom", { fabric: "denim" }),
    };
    expect(rubric.texture(mixed)).toBeGreaterThan(rubric.texture(canadianTuxedo));
  });

  it("rain and cold shape the context score", () => {
    const cold = new OutfitRubric(
      makeStyleContext({ weather: weather(5, 9, true) }),
      NO_FIT_PREFERENCES,
      new Map(),
    );
    const tee = piece("Tee", "top", { warmth: 2 });
    const jeans = piece("Jeans", "bottom");
    const coat = piece("Wool coat", "outerwear", { warmth: 4, fabric: "wool" });
    const suede = piece("Suede boots", "shoes", { fabric: "suede" });
    const leather = piece("Leather boots", "shoes", { fabric: "leather" });
    const sweater = piece("Sweater", "top", { sub: "sweater", warmth: 3 });
    const layered = cold.contextFit({
      layer: sweater,
      top: tee,
      bottom: jeans,
      outerwear: coat,
      shoes: leather,
    });
    const teeUnderCoat = cold.contextFit({
      top: tee,
      bottom: jeans,
      outerwear: coat,
      shoes: leather,
    });
    const bare = cold.contextFit({ top: tee, bottom: jeans, shoes: leather });
    const thirsty = cold.contextFit({
      layer: sweater,
      top: tee,
      bottom: jeans,
      outerwear: coat,
      shoes: suede,
    });
    expect(layered).toBe(1);
    expect(teeUnderCoat, "a cold day wants a sweater under the coat too").toBeLessThan(layered);
    expect(bare).toBeLessThan(0.5);
    expect(thirsty).toBeLessThan(layered);
  });

  it("comfort mode marks down dress shoes", () => {
    const comfy = new OutfitRubric(
      makeStyleContext({ comfort: true }),
      NO_FIT_PREFERENCES,
      new Map(),
    );
    const loafers = piece("Loafers", "shoes", { sub: "Loafers", formality: 4 });
    const sneakers = piece("Sneakers", "shoes", { sub: "Sneakers", formality: 2 });
    expect(comfy.contextFit({ shoes: loafers })).toBeLessThan(
      comfy.contextFit({ shoes: sneakers }),
    );
  });

  it("freshness rewards one rediscovered piece", () => {
    const a = piece("A", "top");
    const b = piece("B", "bottom");
    const fresh = new OutfitRubric(
      makeStyleContext(),
      NO_FIT_PREFERENCES,
      new Map([
        [a.id, 90],
        [b.id, 0],
      ]),
    );
    expect(fresh.freshness({ top: a, bottom: b })).toBe(0.75);
  });
});

// MARK: - Local stylist

describe("Local stylist", () => {
  it("looks are valid, distinct and repeatable", () => {
    const closet = makeTestCloset();
    const stylist = new LocalStylist(
      pool(closet.all, { context: makeStyleContext({ weather: weather(8, 13) }) }),
    );
    const looks = stylist.looks(3, new SeededGenerator(7));
    expect(looks).toHaveLength(3);
    expect(new Set(looks.map((look) => JSON.stringify(look.look))).size).toBe(3);
    for (const look of looks) {
      expect(stylist.problems(look.look)).toEqual([]);
      expect(look.look.outerwear, "8° calls for a layer").toBeDefined();
    }
    const scores = looks.map((look) => look.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(stylist.looks(3, new SeededGenerator(7)).map((look) => look.look)).toEqual(
      looks.map((look) => look.look),
    );
  });

  it("every look has the pinned piece", () => {
    const closet = makeTestCloset();
    const stylist = new LocalStylist(
      pool(closet.all, { context: makeStyleContext({ pinned: closet.chinos.id }) }),
    );
    const looks = stylist.looks(3, new SeededGenerator(1));
    expect(looks.length).toBeGreaterThan(0);
    expect(looks.every((look) => look.look.bottom === closet.chinos.id)).toBe(true);
  });

  it("rediscover puts a waiting piece in every look", () => {
    const closet = makeTestCloset();
    const stylist = new LocalStylist(
      pool(closet.all, {
        worn: wornMap(closet.all, 3, [[closet.wide, 80]]),
        context: makeStyleContext({ rediscover: true }),
      }),
    );
    const looks = stylist.looks(3, new SeededGenerator(3));
    expect(looks.length).toBeGreaterThan(0);
    expect(looks.every((look) => look.look.bottom === closet.wide.id)).toBe(true);
  });

  it("problems name what's wrong", () => {
    const closet = makeTestCloset();
    const stylist = new LocalStylist(
      pool(closet.all, { context: makeStyleContext({ pinned: closet.oxford.id }) }),
    );
    expect(
      stylist.problems({
        top: closet.jeans.id,
        bottom: closet.chinos.id,
        shoes: closet.sneakers.id,
      }),
    ).toContainEqual({ kind: "wrongSlot", slot: "top" });
    expect(stylist.problems({ top: closet.oxford.id, shoes: closet.sneakers.id })).toContainEqual({
      kind: "noBase",
    });
    expect(
      stylist.problems({ top: closet.tee.id, bottom: closet.jeans.id, shoes: closet.sneakers.id }),
    ).toEqual([{ kind: "missingPinned" }]);
    expect(stylist.problems({ top: closet.oxford.id, bottom: closet.jeans.id })).toEqual([
      { kind: "noShoes" },
    ]);
    expect(
      stylist.problems({ top: newId(), bottom: closet.jeans.id, shoes: closet.sneakers.id }),
    ).toContainEqual({ kind: "unknownPiece" });
  });

  it("swaps are ranked and explained", () => {
    const closet = makeTestCloset();
    const stylist = new LocalStylist(
      pool(closet.all, { worn: wornMap(closet.all, 2, [[closet.chinos, 50]]) }),
    );
    const look = makeLook({
      top: closet.oxford.id,
      bottom: closet.jeans.id,
      shoes: closet.loafers.id,
    });
    const options = stylist.swapOptions("bottom", look);
    expect(options.map((option) => option.item.id).sort()).toEqual(
      [closet.chinos.id, closet.wide.id].sort(),
    );
    const scores = options.map((option) => option.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    const chinos = options.find((option) => option.item.id === closet.chinos.id);
    expect(chinos?.highlights[0]).toBe("Waiting 50 days");
    expect(chinos?.highlights.length).toBeLessThanOrEqual(2);
  });

  it("a cold turn suggests a warm-enough layer", () => {
    const closet = makeTestCloset();
    const stylist = new LocalStylist(
      pool(closet.all, { context: makeStyleContext({ weather: weather(3, 7) }) }),
    );
    const look = makeLook({
      top: closet.tee.id,
      bottom: closet.jeans.id,
      shoes: closet.sneakers.id,
    });
    expect(stylist.layer(look)?.id).toBe(closet.coat.id);
    expect(stylist.layer(lookSetting(look, closet.coat.id, "outerwear"))).toBeUndefined();
    const mild = new LocalStylist(
      pool(closet.all, { context: makeStyleContext({ weather: weather(18, 24) }) }),
    );
    expect(mild.layer(look)).toBeUndefined();
  });

  it("an empty closet gives no looks", () => {
    const stylist = new LocalStylist(pool([piece("Lonely tee", "top")]));
    expect(stylist.looks(3, new SeededGenerator(0))).toEqual([]);
  });
});
