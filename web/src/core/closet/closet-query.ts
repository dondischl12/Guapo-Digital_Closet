import { garmentRole } from "../looks/layering";
import { slotCategory } from "../flat-lay/outfit-slot";
import type { Item } from "../models/item";
import type { WearStatsById } from "../models/records";
import type { CalendarDay } from "../support/calendar-day";
import { compareStrings, folded, localizedStandardCompare, trimmed } from "../support/text";
import { colorLabel } from "../taxonomy/garment-color";
import {
  categoryLabel,
  categoryPluralLabel,
  fitLabel,
  patternLabel,
  seasonLabel,
  statusLabel,
  vibeLabel,
} from "../taxonomy/taxonomy";
import type { GarmentCategory, ItemStatus } from "../taxonomy/taxonomy";
import { idleDays } from "./freshness";

export const CLOSET_SORTS = ["recentlyAdded", "longestUnworn", "mostWorn", "name"] as const;
export type ClosetSort = (typeof CLOSET_SORTS)[number];

export function closetSortLabel(sort: ClosetSort): string {
  switch (sort) {
    case "recentlyAdded":
      return "Recently added";
    case "longestUnworn":
      return "Waiting longest";
    case "mostWorn":
      return "Most worn";
    case "name":
      return "Name";
  }
}

/**
 * Filter + search + sort for the Wardrobe grid. A plain value, so the screen
 * can bind controls to it and tests can run it without any UI.
 */
export interface ClosetQuery {
  /** null means every category. */
  readonly category: GarmentCategory | null;
  /** null means every status. */
  readonly status: ItemStatus | null;
  readonly searchText: string;
  readonly sort: ClosetSort;
}

export function makeClosetQuery(init: Partial<ClosetQuery> = {}): ClosetQuery {
  return {
    category: init.category ?? null,
    status: init.status ?? null,
    searchText: init.searchText ?? "",
    sort: init.sort ?? "recentlyAdded",
  };
}

export function isFiltering(query: ClosetQuery): boolean {
  return query.category !== null || query.status !== null || trimmed(query.searchText) !== "";
}

export function applyClosetQuery(
  query: ClosetQuery,
  items: readonly Item[],
  stats: WearStatsById,
  today: CalendarDay,
  timeZone: string,
): Item[] {
  const tokens = searchTokens(query.searchText);
  const filtered = items.filter(
    (item) =>
      (query.category === null || slotCategory(garmentRole(item)) === query.category) &&
      (query.status === null || item.status === query.status) &&
      (tokens.length === 0 || matchesSearch(item, tokens)),
  );
  return sortItems(filtered, query.sort, stats, today, timeZone);
}

function sortItems(
  items: readonly Item[],
  sort: ClosetSort,
  stats: WearStatsById,
  today: CalendarDay,
  timeZone: string,
): Item[] {
  // Every comparator falls back to name then id, so the order is stable
  // and the grid never reshuffles between renders.
  const tieBreak = (a: Item, b: Item) =>
    localizedStandardCompare(a.name, b.name) || compareStrings(a.id, b.id);

  switch (sort) {
    case "recentlyAdded":
      return [...items].sort((a, b) =>
        a.createdAt === b.createdAt ? tieBreak(a, b) : b.createdAt - a.createdAt,
      );
    case "name":
      return [...items].sort(tieBreak);
    case "mostWorn":
      return [...items].sort((a, b) => {
        const left = stats.get(a.id)?.wearCount ?? 0;
        const right = stats.get(b.id)?.wearCount ?? 0;
        return left === right ? tieBreak(a, b) : right - left;
      });
    case "longestUnworn": {
      const idle = new Map(
        items.map((item) => [item.id, idleDays(item, stats.get(item.id), today, timeZone)]),
      );
      return [...items].sort((a, b) => {
        const left = idle.get(a.id) ?? 0;
        const right = idle.get(b.id) ?? 0;
        return left === right ? tieBreak(a, b) : right - left;
      });
    }
  }
}

// MARK: Search

/** Folded words of a search, split on whitespace and commas. */
export function searchTokens(text: string): string[] {
  return folded(text)
    .split(/[\p{White_Space},]+/u)
    .filter((token) => token !== "");
}

/** Every token must appear in at least one field (AND across tokens). */
export function matchesSearch(item: Item, tokens: readonly string[]): boolean {
  const haystack = searchableText(item);
  return tokens.every((token) => haystack.includes(token));
}

/** Everything a search looks at, folded: names, labels, tags, status. */
export function searchableText(item: Item): string {
  const parts: string[] = [
    item.name,
    categoryLabel(item.category),
    categoryPluralLabel(item.category),
  ];
  for (const part of [
    item.subcategory,
    item.fabric,
    item.brand,
    item.pattern === null ? null : patternLabel(item.pattern),
    item.fit === null ? null : fitLabel(item.fit),
  ]) {
    if (part !== null) parts.push(part);
  }
  parts.push(...item.colors.map(colorLabel));
  parts.push(...item.vibes.map(vibeLabel));
  parts.push(...item.seasons.map(seasonLabel));
  parts.push(statusLabel(item.status));
  return folded(parts.join(" "));
}
