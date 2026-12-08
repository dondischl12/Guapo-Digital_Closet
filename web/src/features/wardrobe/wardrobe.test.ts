import { describe, expect, it } from "vitest";
import {
  addDays,
  draftFromItem,
  makeCalendarDay,
  makeClosetQuery,
  makeItem,
  makeItemDraft,
} from "../../core";
import type { CalendarDay, Item, ItemDraft } from "../../core";
import {
  categoryOptions,
  colorsText,
  isDefaultView,
  itemFacts,
  itemHash,
  itemIdFromHash,
  itemKicker,
  piecesLabel,
  sameDraft,
  statusNote,
  viewSummary,
  wearLine,
  withFitNotes,
} from "./wardrobe";

const TODAY = makeCalendarDay(2026, 12, 7) as CalendarDay;
const OWNER = "0c0a7000-0000-4000-8000-0000000000aa";

function piece(init: Partial<Item> = {}): Item {
  const id = init.id ?? "0c0a7000-0000-4000-8000-000000000001";
  return makeItem({
    imagePath: `${OWNER}/items/${id}/original.jpg`,
    cutoutPath: `${OWNER}/items/${id}/cutout.png`,
    createdAt: Date.UTC(2026, 10, 1),
    name: "Oatmeal crewneck",
    category: "top",
    colors: ["oatmeal"],
    ...init,
    id,
  });
}

describe("Wardrobe grid", () => {
  it("offers All, then only the categories the closet holds, in taxonomy order", () => {
    const items = [
      piece({ category: "shoes" }),
      piece({ category: "top" }),
      piece({ category: "shoes" }),
    ];
    expect(categoryOptions(items)).toEqual([
      { value: null, title: "All" },
      { value: "top", title: "Tops" },
      { value: "shoes", title: "Shoes" },
    ]);
    expect(categoryOptions([])).toEqual([{ value: null, title: "All" }]);
  });

  it("counts pieces in words", () => {
    expect(piecesLabel(0)).toBe("0 pieces");
    expect(piecesLabel(1)).toBe("1 piece");
    expect(piecesLabel(14)).toBe("14 pieces");
  });

  it("names what the sort-and-filter button has changed", () => {
    expect(isDefaultView(makeClosetQuery())).toBe(true);
    expect(viewSummary(makeClosetQuery())).toBeNull();
    // Search and category show on screen; they don't light the button.
    expect(isDefaultView(makeClosetQuery({ searchText: "navy", category: "top" }))).toBe(true);
    expect(viewSummary(makeClosetQuery({ sort: "longestUnworn" }))).toBe("Waiting longest");
    expect(viewSummary(makeClosetQuery({ sort: "name", status: "laundry" }))).toBe(
      "Name, In the wash",
    );
    expect(isDefaultView(makeClosetQuery({ status: "stored" }))).toBe(false);
  });
});

describe("Piece page", () => {
  it("puts the category over the name, with the type when there is one", () => {
    expect(itemKicker(piece({ subcategory: "crewneck" }))).toBe("Top · crewneck");
    expect(itemKicker(piece({ subcategory: null }))).toBe("Top");
    expect(itemKicker(piece({ subcategory: "  " }))).toBe("Top");
  });

  it("tells how often and how lately it was worn", () => {
    expect(wearLine(undefined, TODAY)).toBe("Never worn");
    const stats = { itemId: "x", wearCount: 3, lastWornOn: addDays(TODAY, -4) };
    expect(wearLine(stats, TODAY)).toBe("Worn 3 times · Last worn 4 days ago");
    expect(wearLine({ ...stats, wearCount: 1, lastWornOn: TODAY }, TODAY)).toBe(
      "Worn once · Worn today",
    );
  });

  it("lists the facts in the app's order and leaves out blanks", () => {
    const full = piece({
      pattern: "stripe",
      fit: "relaxed",
      formality: 3,
      warmth: 4,
      seasons: ["winter", "fall"],
      vibes: ["minimal", "old_money"],
      fabric: "merino wool",
      brand: "Sunspel",
    });
    expect(itemFacts(full)).toEqual([
      { label: "Pattern", value: "Stripe" },
      { label: "Fit", value: "Relaxed" },
      { label: "Formality", value: "Smart casual" },
      { label: "Warmth", value: "Warm" },
      { label: "Seasons", value: "Fall, Winter" },
      { label: "Vibe", value: "Minimal, Old money" },
      { label: "Fabric", value: "Merino wool" },
      { label: "Brand", value: "Sunspel" },
    ]);
    expect(itemFacts(piece())).toEqual([]);
  });

  it("says how a shoe photo is drawn, for shoes only", () => {
    expect(itemFacts(piece({ category: "shoes", singleShoe: true }))).toEqual([
      { label: "Photo", value: "One shoe, drawn as a pair" },
    ]);
    expect(itemFacts(piece({ category: "shoes" }))).toEqual([{ label: "Photo", value: "A pair" }]);
  });

  it("names the colors in order", () => {
    expect(colorsText(piece({ colors: ["navy", "white"] }))).toBe("Navy, White");
  });

  it("explains a status only when looks skip the piece", () => {
    expect(statusNote("available")).toBeNull();
    expect(statusNote("laundry")).toBe("Today's looks skip pieces that are in the wash.");
    expect(statusNote("stored")).toBe("Today's looks skip pieces that are stored.");
  });

  it("saves fit notes only when they change, and blank clears them", () => {
    const item = piece({ fitNotes: "Runs short" });
    expect(withFitNotes(item, "  Runs short \n")).toBeNull();
    expect(withFitNotes(item, "Runs long")?.fitNotes).toBe("Runs long");
    expect(withFitNotes(item, "   ")?.fitNotes).toBeNull();
    expect(withFitNotes(piece({ fitNotes: null }), "")).toBeNull();
  });
});

describe("Piece route", () => {
  it("reads a piece's id from the hash, under the wardrobe tab only", () => {
    const id = "0c0a7000-0000-4000-8000-000000000001";
    expect(itemIdFromHash(`#/wardrobe/${id}`)).toBe(id);
    expect(itemIdFromHash(`#wardrobe/${id}/`)).toBe(id);
    expect(itemIdFromHash("#/wardrobe")).toBeNull();
    expect(itemIdFromHash("#/wardrobe/")).toBeNull();
    expect(itemIdFromHash(`#/today/${id}`)).toBeNull();
    expect(itemIdFromHash(`#/wardrobe/${id}/edit`)).toBeNull();
    expect(itemIdFromHash("")).toBeNull();
  });

  it("round-trips any id and ignores a malformed one", () => {
    expect(itemIdFromHash(itemHash("a b/c"))).toBe("a b/c");
    expect(itemIdFromHash("#/wardrobe/%E0%A4%A")).toBeNull();
  });
});

describe("Edit sheet", () => {
  it("compares drafts field by field", () => {
    const item = piece({ colors: ["navy", "white"], seasons: ["fall"], vibes: ["classic"] });
    const draft = draftFromItem(item);
    expect(sameDraft(draft, draftFromItem(item))).toBe(true);
    const changes: Partial<ItemDraft>[] = [
      { name: "Navy crewneck" },
      { category: "outerwear" },
      { subcategory: "sweater" },
      { colors: ["white", "navy"] },
      { pattern: "solid" },
      { formality: 2 },
      { seasons: ["fall", "winter"] },
      { warmth: 3 },
      { fit: "slim" },
      { vibes: [] },
      { fabric: "wool" },
      { brand: "Uniqlo" },
      { fitNotes: "Boxy" },
      { status: "stored" },
      { singleShoe: true },
    ];
    for (const change of changes) {
      expect(sameDraft(draft, { ...draft, ...change })).toBe(false);
    }
    // Every field of the draft is covered above: a new one must be added there too.
    expect(new Set(changes.flatMap((change) => Object.keys(change)))).toEqual(
      new Set(Object.keys(makeItemDraft())),
    );
  });
});
