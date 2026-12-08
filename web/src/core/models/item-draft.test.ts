import { describe, expect, it } from "vitest";
import { newId, testItem } from "../test-support";
import type { GarmentColor } from "../taxonomy/garment-color";
import {
  applyDraft,
  draftFromItem,
  draftFromTags,
  draftIssues,
  isDraftValid,
  makeItemDraft,
  makeItemFromDraft,
  toggleDraftColor,
} from "./item-draft";
import type { ItemTags } from "./item-tags";
import { cutoutPhotoPath } from "./records";

const CREATED_AT = Date.UTC(2026, 11, 7, 17);

describe("Item draft", () => {
  const tags: ItemTags = {
    name: "White leather sneakers",
    category: "shoes",
    subcategory: "sneakers",
    colors: ["white", "grey"],
    pattern: "solid",
    formality: 2,
    seasons: ["summer", "spring"],
    warmth: 2,
    fit: "regular",
    vibes: ["minimal"],
    fabric: "leather",
    brand: "Common Projects",
  };

  it("prefills from tags and vision", () => {
    const draft = draftFromTags(tags, true);
    expect(draft.singleShoe).toBe(true);
    expect(draft.brand).toBe("Common Projects");
    expect(draftFromTags(tags, false).singleShoe).toBe(false);
  });

  it("single shoe only applies to shoes", () => {
    const draft = { ...draftFromTags(tags, true), category: "top" as const };
    const item = makeItemFromDraft(draft, { id: newId(), owner: newId(), createdAt: CREATED_AT });
    expect(item.singleShoe).toBe(false);
  });

  it("makeItem normalizes and places photos in the owner's folder", () => {
    const draft = {
      ...draftFromTags(tags),
      name: "  White leather sneakers ",
      subcategory: " Sneakers ",
      brand: "   ",
      fitNotes: "Run half a size big",
    };
    const owner = newId();
    const id = newId();
    const item = makeItemFromDraft(draft, { id, owner, createdAt: CREATED_AT });
    expect(item.name).toBe("White leather sneakers");
    expect(item.subcategory).toBe("sneakers");
    expect(item.brand).toBeNull();
    expect(item.seasons, "canonical season order").toEqual(["spring", "summer"]);
    expect(item.cutoutPath).toBe(cutoutPhotoPath(owner, id));
    expect(item.fitNotes).toBe("Run half a size big");
    expect(item.createdAt).toBe(CREATED_AT);
  });

  it("validates name and colors", () => {
    const draft = draftFromTags(tags);
    expect(isDraftValid(draft)).toBe(true);
    expect(draftIssues({ ...draft, name: " ", colors: [] })).toEqual([
      "nameMissing",
      "colorMissing",
    ]);
  });

  it("toggling respects limits and order", () => {
    let draft = makeItemDraft();
    for (const color of ["navy", "white", "grey", "red"] satisfies GarmentColor[]) {
      draft = toggleDraftColor(draft, color);
    }
    expect(draft.colors, "a fourth color is ignored").toEqual(["navy", "white", "grey"]);
    draft = toggleDraftColor(draft, "navy");
    expect(draft.colors).toEqual(["white", "grey"]);
  });

  it("round-trips through an item", () => {
    const item = testItem("Olive cargos", "bottom", { colors: ["olive"] });
    expect(applyDraft(draftFromItem(item), item)).toEqual(item);
  });

  // Beyond the Swift suite: the name limit counts code points, the unit of the
  // database CHECK, so an emoji-heavy name can't pass here and fail on insert.

  it("measures the name in code points", () => {
    const draft = draftFromTags(tags);
    expect(draftIssues({ ...draft, name: "a".repeat(60) })).toEqual([]);
    // 31 graphemes (Swift's count would pass it) but 62 code points.
    expect(draftIssues({ ...draft, name: "👍🏽".repeat(31) })).toEqual(["nameTooLong"]);
  });
});
