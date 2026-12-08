import { describe, expect, it } from "vitest";
import { makeTestCloset, pool, weather, wornMap } from "../test-support";
import { SeededGenerator } from "../support/stable-random";
import { characterCount } from "../support/text";
import { LocalStylist } from "./local-stylist";
import { duration, lookName, lookReason, spelled } from "./look-copy";
import { makeStyleContext } from "./style-context";

describe("Look copy", () => {
  it("names follow color and structure", () => {
    const closet = makeTestCloset();
    expect(lookName([closet.tee, closet.jeans, closet.sneakers])).toBe("The tonal edit");
    expect(lookName([closet.oxford, closet.chinos, closet.coat])).toBe("The light blue layer");
    expect(lookName([closet.knit, closet.wide], new Set(["The tonal edit"]))).toBe("The tonal mix");
    expect(lookName([])).toBe("Today's look");
  });

  it("the reason leads with the longest-waiting piece", () => {
    const closet = makeTestCloset();
    const built = pool(closet.all, {
      worn: new Map([
        [closet.loafers.id, 41],
        [closet.oxford.id, 2],
        [closet.chinos.id, 3],
      ]),
    });
    const reason = lookReason(
      { top: closet.oxford, bottom: closet.chinos, shoes: closet.loafers },
      built,
    );
    expect(reason).toBe("The loafers have waited six weeks for this.");
  });

  it("the reason mentions the layer the weather calls for", () => {
    const closet = makeTestCloset();
    const built = pool(closet.all, {
      worn: wornMap(closet.all, 1),
      context: makeStyleContext({ weather: weather(6, 11, true) }),
    });
    const reason = lookReason(
      { top: closet.knit, bottom: closet.jeans, shoes: closet.sneakers, outerwear: closet.shell },
      built,
    );
    expect(reason.endsWith("The rain jacket handles 6–11° and the rain.")).toBe(true);
    expect(characterCount(reason)).toBeLessThanOrEqual(160);
  });

  it("on-phone looks get distinct names", () => {
    const closet = makeTestCloset();
    const stylist = new LocalStylist(pool(closet.all));
    const looks = stylist.styledLooks(3, new SeededGenerator(11));
    expect(looks).toHaveLength(3);
    expect(new Set(looks.map((look) => look.name)).size).toBe(3);
    expect(looks.every((look) => look.source === "local" && look.reason !== "")).toBe(true);
  });

  it.each([
    [1, "a day"],
    [9, "9 days"],
    [41, "six weeks"],
    [100, "three months"],
    [400, "over a year"],
  ])("%i days read as %s", (days, text) => {
    expect(duration(days)).toBe(text);
  });

  // Beyond the Swift suite.

  it("spells small numbers and groups large ones", () => {
    expect(spelled(0)).toBe("zero");
    expect(spelled(12)).toBe("twelve");
    expect(spelled(13)).toBe("13");
    expect(spelled(1234)).toBe("1,234");
  });
});
