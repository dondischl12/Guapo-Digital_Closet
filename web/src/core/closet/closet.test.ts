import { describe, expect, it } from "vitest";
import type { Item } from "../models/item";
import type { WearStats } from "../models/records";
import { BOSTON, TEST_TODAY, testItem, wornDaysAgo } from "../test-support";
import type { Uuid } from "../support/wire";
import { applyClosetQuery, isFiltering, makeClosetQuery } from "./closet-query";
import type { ClosetQuery } from "./closet-query";
import { closetSummary, idleDays, isStale } from "./freshness";

describe("Freshness and summary", () => {
  it("idle days count from the last wear", () => {
    const coat = testItem("Coat", "outerwear", { addedDaysAgo: 400 });
    expect(idleDays(coat, wornDaysAgo(41, coat), TEST_TODAY, BOSTON)).toBe(41);
  });

  it("never-worn pieces count from when they were added", () => {
    const fresh = testItem("New tee", "top", { addedDaysAgo: 3 });
    const old = testItem("Forgotten tee", "top", { addedDaysAgo: 90 });
    expect(idleDays(fresh, undefined, TEST_TODAY, BOSTON)).toBe(3);
    expect(isStale(fresh, undefined, TEST_TODAY, BOSTON)).toBe(false);
    expect(isStale(old, wornDaysAgo(null, old), TEST_TODAY, BOSTON)).toBe(true);
  });

  it("the stale threshold is inclusive", () => {
    const item = testItem("Shirt", "top");
    expect(isStale(item, wornDaysAgo(30, item), TEST_TODAY, BOSTON)).toBe(true);
    expect(isStale(item, wornDaysAgo(29, item), TEST_TODAY, BOSTON)).toBe(false);
  });

  it("summary counts the wardrobe header", () => {
    const wornToday = testItem("A", "top");
    const wornLastMonth = testItem("B", "bottom");
    const stale = testItem("C", "outerwear");
    const staleInWash = testItem("D", "top", { status: "laundry" });
    const items = [wornToday, wornLastMonth, stale, staleInWash];
    const stats = new Map<Uuid, WearStats>([
      [wornToday.id, wornDaysAgo(0, wornToday)],
      [wornLastMonth.id, wornDaysAgo(10, wornLastMonth)], // Nov 27
      [stale.id, wornDaysAgo(45, stale)],
      [staleInWash.id, wornDaysAgo(60, staleInWash)],
    ]);
    const summary = closetSummary(items, stats, TEST_TODAY, BOSTON);
    expect(summary.pieceCount).toBe(4);
    expect(summary.wornThisMonth).toBe(1);
    expect(summary.waitingTheirTurn, "laundry doesn't count as waiting").toBe(1);
    expect(summary.inTheWash).toBe(1);
  });
});

describe("Closet query", () => {
  const coat = testItem("Long charcoal coat", "outerwear", {
    colors: ["charcoal"],
    addedDaysAgo: 400,
  });
  const crew = testItem("Oatmeal crewneck", "top", { colors: ["oatmeal"], addedDaysAgo: 5 });
  const jeans = testItem("Indigo jeans", "bottom", {
    colors: ["indigo"],
    addedDaysAgo: 50,
    status: "laundry",
  });
  const tee = testItem("Crème tee", "top", { colors: ["cream"], addedDaysAgo: 20 });

  const items: readonly Item[] = [coat, crew, jeans, tee];
  const stats = new Map<Uuid, WearStats>([
    [coat.id, wornDaysAgo(41, coat, 3)],
    [crew.id, wornDaysAgo(null, crew)],
    [jeans.id, wornDaysAgo(1, jeans, 31)],
    [tee.id, wornDaysAgo(2, tee, 6)],
  ]);

  const run = (query: ClosetQuery) =>
    applyClosetQuery(query, items, stats, TEST_TODAY, BOSTON).map((item) => item.name);

  it("filters by category and status", () => {
    expect(run(makeClosetQuery({ category: "top", sort: "name" }))).toEqual([
      "Crème tee",
      "Oatmeal crewneck",
    ]);
    expect(run(makeClosetQuery({ status: "laundry" }))).toEqual(["Indigo jeans"]);
  });

  it("search is case and diacritic insensitive across fields", () => {
    expect(run(makeClosetQuery({ searchText: "CREME" }))).toEqual(["Crème tee"]);
    expect(run(makeClosetQuery({ searchText: "charcoal outerwear" }))).toEqual([
      "Long charcoal coat",
    ]);
    expect(run(makeClosetQuery({ searchText: "in the wash" }))).toEqual(["Indigo jeans"]);
    expect(run(makeClosetQuery({ searchText: "tops, oatmeal" }))).toEqual(["Oatmeal crewneck"]);
    expect(run(makeClosetQuery({ searchText: "velvet" }))).toEqual([]);
  });

  it("sorts by recency, wear and idleness", () => {
    expect(run(makeClosetQuery({ sort: "recentlyAdded" }))).toEqual([
      "Oatmeal crewneck",
      "Crème tee",
      "Indigo jeans",
      "Long charcoal coat",
    ]);
    expect(run(makeClosetQuery({ sort: "mostWorn" }))[0]).toBe("Indigo jeans");
    expect(run(makeClosetQuery({ sort: "longestUnworn" }))).toEqual([
      "Long charcoal coat",
      "Oatmeal crewneck",
      "Crème tee",
      "Indigo jeans",
    ]);
  });

  it("reports whether it is filtering", () => {
    expect(isFiltering(makeClosetQuery())).toBe(false);
    expect(isFiltering(makeClosetQuery({ searchText: "   " }))).toBe(false);
    expect(isFiltering(makeClosetQuery({ category: "shoes" }))).toBe(true);
  });

  // Beyond the Swift suite.

  it("search folds full-width characters too", () => {
    expect(run(makeClosetQuery({ searchText: "ＣＯＡＴ" }))).toEqual(["Long charcoal coat"]);
  });
});
