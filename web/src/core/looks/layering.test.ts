import { describe, expect, it } from "vitest";
import { EMPTY_FIT_PROFILE } from "../models/records";
import { LocalStylist } from "../styling/local-stylist";
import { OutfitRubric } from "../styling/outfit-rubric";
import { fitPreferences, makeStyleContext } from "../styling/style-context";
import { makeStyleRequest } from "../styling/style-wire";
import { SeededGenerator } from "../support/stable-random";
import { piece, pool, weather } from "../test-support";
import { isMidLayer, layeringSlots } from "./layering";

describe("Layering", () => {
  const shirt = piece("Blue oxford", "top", {
    sub: "oxford shirt",
    colors: ["light_blue"],
    formality: 3,
    warmth: 2,
  });
  const quarterZip = piece("Grey quarter-zip", "top", {
    sub: "quarter-zip",
    colors: ["grey"],
    formality: 3,
    warmth: 3,
  });
  const hoodie = piece("Black hoodie", "top", {
    sub: "hoodie",
    colors: ["black"],
    formality: 1,
    warmth: 3,
  });
  const jeans = piece("Dark jeans", "bottom", { sub: "jeans", colors: ["navy"], formality: 2 });
  const loafers = piece("Loafers", "shoes", { sub: "loafers", colors: ["brown"], formality: 3 });
  const parka = piece("Parka", "outerwear", {
    sub: "parka",
    colors: ["olive"],
    formality: 2,
    warmth: 5,
  });

  it("knits, sweatshirts and overshirts are mid layers", () => {
    for (const sub of [
      "quarter-zip",
      "Cable-knit sweater",
      "crewneck",
      "cardigan",
      "hoodie",
      "sweatshirt",
      "overshirt",
    ]) {
      expect(isMidLayer(piece(sub, "top", { sub })), sub).toBe(true);
    }
    for (const sub of ["t-shirt", "crewneck tee", "oxford shirt", "polo", "turtleneck", "tank"]) {
      expect(isMidLayer(piece(sub, "top", { sub })), sub).toBe(false);
    }
    expect(
      isMidLayer(piece("Black hoodie", "outerwear", { sub: "hoodie" })),
      "specific type wins",
    ).toBe(true);
    expect(isMidLayer(piece("Mystery", "top")), "no subcategory, no guess").toBe(false);
  });

  it("a mid layer goes over a base top or stands in when there is none", () => {
    const withBase = layeringSlots([shirt, quarterZip, jeans]);
    expect(withBase.get(quarterZip.id)).toBe("layer");
    expect(withBase.get(shirt.id)).toBe("top");
    const withoutBase = layeringSlots([quarterZip, hoodie, jeans]);
    expect(withoutBase.get(quarterZip.id)).toBe("top");
    expect(withoutBase.get(hoodie.id)).toBe("top");
  });

  it("the pool puts the quarter-zip over the shirt", () => {
    const built = pool([shirt, quarterZip, jeans, loafers], {
      context: makeStyleContext({ weather: weather(6, 11) }),
    });
    expect(built.candidates("layer").map((item) => item.id)).toEqual([quarterZip.id]);
    expect(built.candidates("top").map((item) => item.id)).toEqual([shirt.id]);
    expect(built.canMakeLook).toBe(true);
  });

  it("a mid layer is left out on a warm day", () => {
    const built = pool([shirt, quarterZip, jeans, loafers], {
      context: makeStyleContext({ weather: weather(22, 29) }),
    });
    expect(built.candidates("layer")).toEqual([]);
    expect(built.candidates("top").map((item) => item.id)).toEqual([shirt.id]);
  });

  it("cold-day looks layer a shirt under the quarter-zip", () => {
    const built = pool([shirt, quarterZip, jeans, loafers, parka], {
      context: makeStyleContext({ weather: weather(2, 7) }),
    });
    const stylist = new LocalStylist(built);
    const look = stylist.looks(1, new SeededGenerator(3))[0]?.look;
    expect(look?.layer).toBe(quarterZip.id);
    expect(look?.top, "the shirt stays under the quarter-zip").toBe(shirt.id);
    expect(look?.outerwear).toBe(parka.id);
  });

  it("a layer without a top under it is not a look", () => {
    const stylist = new LocalStylist(pool([shirt, quarterZip, jeans, loafers]));
    const problems = stylist.problems({
      layer: quarterZip.id,
      bottom: jeans.id,
      shoes: loafers.id,
    });
    expect(problems).toContainEqual({ kind: "noBase" });
    const wrongSlot = stylist.problems({
      top: loafers.id,
      bottom: jeans.id,
      shoes: loafers.id,
    });
    expect(wrongSlot, "shoes cannot become tops").toContainEqual({
      kind: "wrongSlot",
      slot: "top",
    });
  });

  it("the layer is the top you see and adds warmth", () => {
    const rubric = new OutfitRubric(
      makeStyleContext({ weather: weather(6, 11) }),
      fitPreferences(EMPTY_FIT_PROFILE),
      new Map(),
    );
    const alone = rubric.score({ top: shirt, bottom: jeans, shoes: loafers });
    const layered = rubric.score({ layer: quarterZip, top: shirt, bottom: jeans, shoes: loafers });
    expect(
      layered.dimensions.context,
      "a layer makes a cool day without a coat work",
    ).toBeGreaterThan(alone.dimensions.context);
    expect(OutfitRubric.visibleTop({ layer: quarterZip, top: shirt })).toBe(quarterZip);
  });

  it("the wire sends the layer slot", () => {
    const built = pool([shirt, quarterZip, jeans, loafers], {
      context: makeStyleContext({ weather: weather(6, 11) }),
    });
    const request = makeStyleRequest({
      mode: "outfits",
      count: 3,
      pool: built,
      profile: EMPTY_FIT_PROFILE,
    });
    const slots = new Map(request.candidates.map((candidate) => [candidate.name, candidate.slot]));
    expect(slots.get("Grey quarter-zip")).toBe("layer");
    expect(slots.get("Blue oxford")).toBe("top");
  });
});

describe("Complete outfits around 8°C", () => {
  const tee = piece("White tee", "top", { warmth: 2 });
  const hoodie = piece("Grey hoodie", "top", { warmth: 3 });
  const base = piece("Long-sleeve undershirt", "top", { warmth: 2 });
  const jacket = piece("Suede jacket", "top", { warmth: 2, fabric: "suede" });
  const jeans = piece("Jeans", "bottom");
  const coat = piece("Winter coat", "outerwear", { warmth: 5 });
  const dry = weather(8, 12);
  const stylist = new LocalStylist(
    pool([tee, hoodie, base, jacket, jeans, coat], {
      context: makeStyleContext({ occasion: "class", weather: dry }),
    }),
  );
  it("keeps a jacket out of the shirt swaps and leaves the parka out of a mild forecast", () => {
    expect(stylist.pool.candidates("outerwear").map((i) => i.id)).toEqual([jacket.id]);
    const look = { top: tee.id, layer: hoodie.id, bottom: jeans.id };
    expect(stylist.layer(look)).toBeUndefined();
    expect(stylist.swapOptions("top", look).map((i) => i.item.id)).toEqual([base.id]);
  });
  it("can wear a hoodie either way but keeps a dedicated undershirt covered", () => {
    expect(stylist.problems({ top: base.id, bottom: jeans.id })).toContainEqual({ kind: "noBase" });
    expect(stylist.problems({ top: hoodie.id, bottom: jeans.id })).toEqual([]);
    expect(stylist.problems({ top: base.id, layer: hoodie.id, bottom: jeans.id })).toEqual([]);
  });
});
