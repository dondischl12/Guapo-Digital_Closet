import { describe, expect, it } from "vitest";
import { sampleCloset, SIGNATURE_LOOK } from "../samples/sample-closet";
import { SeededGenerator } from "../support/stable-random";
import { currentSeason } from "../taxonomy/taxonomy";
import { BOSTON, newId, TEST_TODAY, testItem } from "../test-support";
import { isLookEmpty, lookItemIds, lookPruned, lookSetting, looksEqual, makeLook } from "./look";
import { LookBuilder } from "./look-builder";

describe("Look", () => {
  it("full body and separates are exclusive", () => {
    const [top, bottom, dress] = [newId(), newId(), newId()];
    let look = makeLook({ top, bottom });
    look = lookSetting(look, dress, "full_body");
    expect(look.top).toBeUndefined();
    expect(look.bottom).toBeUndefined();
    expect(look.full_body).toBe(dress);
    look = lookSetting(look, top, "top");
    expect(look.full_body).toBeUndefined();
    expect(look.top).toBe(top);
  });

  it("an item occupies one slot", () => {
    const id = newId();
    const look = lookSetting(makeLook({ top: id }), id, "outerwear");
    expect(look.top).toBeUndefined();
    expect(look.outerwear).toBe(id);
  });

  it("item ids follow slot order", () => {
    const [coat, shoes, top] = [newId(), newId(), newId()];
    const look = makeLook({ shoes, top, outerwear: coat });
    expect(lookItemIds(look)).toEqual([coat, top, shoes]);
  });

  it("pruning drops missing pieces", () => {
    const [top, shoes] = [newId(), newId()];
    const look = lookPruned(makeLook({ top, shoes }), new Set([shoes]));
    expect(lookItemIds(look)).toEqual([shoes]);
  });

  // Beyond the Swift suite: equal looks serialize the same, whatever order they were built in.

  it("equal looks have the same keys in slot order", () => {
    const [top, shoes] = [newId(), newId()];
    const a = makeLook({ shoes, top });
    const b = lookSetting(lookSetting(makeLook(), top, "top"), shoes, "shoes");
    expect(looksEqual(a, b)).toBe(true);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(Object.keys(lookSetting(a, null, "top"))).toEqual(["shoes"]);
  });
});

describe("Look builder", () => {
  const snapshot = sampleCloset(TEST_TODAY, BOSTON);
  const builder = () => new LookBuilder(snapshot.items, snapshot.stats, TEST_TODAY, BOSTON);

  it("candidates exclude laundry and stored pieces", () => {
    const tops = builder()
      .candidates("top")
      .map((item) => item.name);
    expect(tops, "in the wash").not.toContain("Cream heavyweight tee");
    const layers = builder()
      .candidates("outerwear")
      .map((item) => item.name);
    expect(layers, "stored").not.toContain("Black down puffer");
  });

  it("candidates put in-season first, then longest waiting", () => {
    const looks = builder();
    const season = currentSeason(TEST_TODAY);
    const shoes = looks.candidates("shoes");
    const inSeason = shoes.map(
      (item) => item.seasons.length === 0 || item.seasons.includes(season),
    );
    const sorted = [...inSeason].sort((a, b) => Number(b) - Number(a));
    expect(inSeason, "in-season pieces come first").toEqual(sorted);
    for (const group of [true, false]) {
      const idle = shoes
        .filter((_, index) => inSeason[index] === group)
        .map((item) => looks.idleDays(item));
      expect(idle, "longest waiting first within each group").toEqual(
        [...idle].sort((a, b) => b - a),
      );
    }
    expect(shoes.map((item) => item.name)).toEqual([
      "Black penny loafers",
      "Suede boots",
      "White sneakers",
    ]);
  });

  it("swap options never offer the current piece", () => {
    const options = builder().swapOptions("shoes", SIGNATURE_LOOK);
    expect(options.some((item) => item.id === SIGNATURE_LOOK.shoes)).toBe(false);
    expect(options.length).toBeGreaterThan(0);
  });

  it("winter suggestions are complete and wearable", () => {
    const looks = builder();
    const generator = new SeededGenerator(7);
    for (let run = 0; run < 50; run += 1) {
      const look = looks.suggest(generator);
      expect(look.top !== undefined && look.bottom !== undefined && look.shoes !== undefined).toBe(
        true,
      );
      expect(look.outerwear, "December adds a layer").toBeDefined();
      for (const id of lookItemIds(look)) {
        expect(looks.item(id)?.status).toBe("available");
      }
    }
  });

  it("rediscover always includes a stale piece", () => {
    const looks = builder();
    const generator = new SeededGenerator(42);
    for (let run = 0; run < 100; run += 1) {
      const narrative = looks.narrative(looks.suggest(generator, { rediscover: true }));
      expect(narrative.staleCount).toBeGreaterThanOrEqual(1);
      expect(narrative.longestWaiting).not.toBeNull();
    }
  });

  it("suggestions are reproducible for a seed", () => {
    const looks = builder();
    expect(looks.suggest(new SeededGenerator(2026))).toEqual(
      looks.suggest(new SeededGenerator(2026)),
    );
  });

  it("idle pieces surface more often than favorites", () => {
    const looks = builder();
    const generator = new SeededGenerator(1);
    const counts = new Map<string, number>();
    for (let run = 0; run < 2000; run += 1) {
      const name = looks.item(looks.suggest(generator, { includeOuterwear: false }).bottom)?.name;
      if (name !== undefined) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    // Olive cargos: 58 idle days. Indigo straight jeans: worn 2 days ago.
    const cargos = counts.get("Olive cargos") ?? 0;
    const jeans = counts.get("Indigo straight jeans") ?? 0;
    expect(cargos).toBeGreaterThan(jeans * 3);
    expect(jeans, "favorites still show up").toBeGreaterThan(0);
  });

  it("single-slot picks respect exclusions and availability", () => {
    const looks = builder();
    const generator = new SeededGenerator(9);
    const beanie = looks.candidates("accessory")[0];
    expect(beanie?.name).toBe("Grey ribbed beanie");
    if (beanie === undefined) return;
    expect(looks.suggestPiece("accessory", generator)?.id).toBe(beanie.id);
    expect(looks.suggestPiece("accessory", generator, new Set([beanie.id]))).toBeUndefined();
    // The stored puffer is never offered.
    for (let run = 0; run < 200; run += 1) {
      expect(looks.suggestPiece("outerwear", generator)?.name).not.toBe("Black down puffer");
    }
  });

  it("a closet without bottoms falls back gracefully", () => {
    const onlyTop = testItem("Tee", "top");
    const generator = new SeededGenerator(3);
    const looks = new LookBuilder([onlyTop], new Map(), TEST_TODAY, BOSTON);
    expect(lookItemIds(looks.suggest(generator))).toEqual([onlyTop.id]);
    const empty = new LookBuilder([], new Map(), TEST_TODAY, BOSTON);
    expect(isLookEmpty(empty.suggest(generator))).toBe(true);
  });

  it("the narrative only calls out genuinely stale pieces", () => {
    const looks = builder();
    const freshShoes = looks.candidates("shoes").at(-1);
    expect(freshShoes).toBeDefined();
    const fresh = makeLook({ shoes: freshShoes?.id });
    expect(looks.narrative(fresh).longestWaiting).toBeNull();
    const signature = looks.narrative(SIGNATURE_LOOK);
    expect(signature.longestWaiting?.name).toBe("Long charcoal coat");
    expect(signature.longestWaitingDays).toBe(41);
  });

  it("flat-lay pieces carry pair rendering", () => {
    const looks = builder();
    const boots = looks.candidates("shoes").find((item) => item.name === "Suede boots");
    expect(boots).toBeDefined();
    const pieces = looks.flatLayPieces(makeLook({ shoes: boots?.id }), new Map());
    expect(pieces[0]?.drawsAsPair).toBe(true);
  });
});
