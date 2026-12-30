import { garmentRole } from "../../core/looks/layering";
import { slotCategory } from "../../core/flat-lay/outfit-slot";
import {
  categoryLabel,
  categoryPluralLabel,
  closetSortLabel,
  colorLabel,
  fitLabel,
  formalityLabel,
  GARMENT_CATEGORIES,
  patternLabel,
  seasonLabel,
  SEASONS,
  statusLabel,
  trimmed,
  vibeLabel,
  warmthLabel,
} from "../../core";
import type {
  CalendarDay,
  ClosetQuery,
  GarmentCategory,
  Item,
  ItemDraft,
  ItemStatus,
  WearStats,
} from "../../core";
import { capitalizedFirst, lastWorn, wearCount } from "../../app/copy";

// The Wardrobe screens' small decisions, kept out of the components so they
// can be tested without a browser.

/** "1 piece", "14 pieces" */
export function piecesLabel(count: number): string {
  return `${count} ${count === 1 ? "piece" : "pieces"}`;
}

/** The grid as it opens: newest first, every status. Search and category are separate. */
export function isDefaultView(query: ClosetQuery): boolean {
  return query.sort === "recentlyAdded" && query.status === null;
}

/** What the sort-and-filter button has set, for its label: "Waiting longest, In the wash". */
export function viewSummary(query: ClosetQuery): string | null {
  const parts: string[] = [];
  if (query.sort !== "recentlyAdded") parts.push(closetSortLabel(query.sort));
  if (query.status !== null) parts.push(statusLabel(query.status));
  return parts.length === 0 ? null : parts.join(", ");
}

export interface CategoryOption {
  /** null is "All". */
  readonly value: GarmentCategory | null;
  readonly title: string;
}

/** "All", then each category the closet actually holds, in taxonomy order. */
export function categoryOptions(items: readonly Item[]): CategoryOption[] {
  const present = new Set(items.map((item) => slotCategory(garmentRole(item))));
  return [
    { value: null, title: "All" },
    ...GARMENT_CATEGORIES.filter((category) => present.has(category)).map((category) => ({
      value: category,
      title: categoryPluralLabel(category),
    })),
  ];
}

/** The caps line over a piece's name: "Top · t-shirt". */
export function itemKicker(item: Item): string {
  const subcategory = item.subcategory === null ? "" : trimmed(item.subcategory);
  return subcategory === ""
    ? categoryLabel(slotCategory(garmentRole(item)))
    : `${categoryLabel(slotCategory(garmentRole(item)))} · ${subcategory}`;
}

/** "Worn 3 times · Last worn 4 days ago", or just "Never worn". */
export function wearLine(stats: WearStats | undefined, today: CalendarDay): string {
  const last = lastWorn(stats, today);
  const count = wearCount(stats?.wearCount ?? 0);
  return last === null ? count : `${count} · ${last}`;
}

export interface ItemFact {
  readonly label: string;
  readonly value: string;
}

/**
 * The facts card under a piece, in the app's order. Blank facts are left
 * out; colors are drawn separately, as swatches.
 */
export function itemFacts(item: Item): ItemFact[] {
  const facts: [string, string | null][] = [
    ["Pattern", item.pattern === null ? null : patternLabel(item.pattern)],
    ["Fit", item.fit === null ? null : fitLabel(item.fit)],
    ["Formality", item.formality === null ? null : formalityLabel(item.formality)],
    ["Warmth", item.warmth === null ? null : warmthLabel(item.warmth)],
    [
      "Seasons",
      item.seasons.length === 0
        ? null
        : SEASONS.filter((season) => item.seasons.includes(season))
            .map(seasonLabel)
            .join(", "),
    ],
    ["Vibe", item.vibes.length === 0 ? null : item.vibes.map(vibeLabel).join(", ")],
    ["Fabric", item.fabric === null ? null : capitalizedFirst(item.fabric)],
    ["Brand", item.brand],
  ];
  if (item.category === "shoes") {
    facts.push(["Photo", item.singleShoe ? "One shoe, drawn as a pair" : "A pair"]);
  }
  return facts.flatMap(([label, value]) => (value === null ? [] : [{ label, value }]));
}

/** "Navy, White" */
export function colorsText(item: Item): string {
  return item.colors.map(colorLabel).join(", ");
}

/** Why today's looks leave a piece out, or null when they don't. */
export function statusNote(status: ItemStatus): string | null {
  switch (status) {
    case "available":
      return null;
    case "laundry":
      return "Today's looks skip pieces that are in the wash.";
    case "stored":
      return "Today's looks skip pieces that are stored.";
  }
}

/**
 * A piece's fit notes as typed, or null when saving them would change
 * nothing. Blank clears the note, like every other text field.
 */
export function withFitNotes(item: Item, text: string): Item | null {
  const notes = trimmed(text);
  const fitNotes = notes === "" ? null : notes;
  return fitNotes === item.fitNotes ? null : { ...item, fitNotes };
}

// MARK: Route

/**
 * A piece's page lives in the hash after the tab (#/wardrobe/<id>), so Back
 * returns to the grid, a reload stays on the piece, and the tab bar still
 * reads "wardrobe".
 */
const ITEM_ROUTE = /^#\/?wardrobe\/([^/?#]+)\/?$/;

export function itemIdFromHash(hash: string): string | null {
  const match = ITEM_ROUTE.exec(hash);
  const encoded = match?.[1];
  if (encoded === undefined) return null;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

export function itemHash(id: string): string {
  return `#/wardrobe/${encodeURIComponent(id)}`;
}

export const WARDROBE_HASH = "#/wardrobe";

// MARK: Editing

function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Has the edit sheet changed anything? Field by field, lists in order. */
export function sameDraft(a: ItemDraft, b: ItemDraft): boolean {
  return (
    a.name === b.name &&
    a.category === b.category &&
    a.subcategory === b.subcategory &&
    sameList(a.colors, b.colors) &&
    a.pattern === b.pattern &&
    a.formality === b.formality &&
    sameList(a.seasons, b.seasons) &&
    a.warmth === b.warmth &&
    a.fit === b.fit &&
    sameList(a.vibes, b.vibes) &&
    a.fabric === b.fabric &&
    a.brand === b.brand &&
    a.fitNotes === b.fitNotes &&
    a.status === b.status &&
    a.singleShoe === b.singleShoe
  );
}
