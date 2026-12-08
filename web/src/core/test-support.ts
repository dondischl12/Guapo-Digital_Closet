// Fixtures shared by the core tests, mirroring GuapoCoreTests' TestSupport.swift
// and the helpers at the top of its styling tests. Not part of the public API.

import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { makeItem } from "./models/item";
import type { Item } from "./models/item";
import { EMPTY_FIT_PROFILE } from "./models/records";
import type { FitProfile, WearStats } from "./models/records";
import { CandidatePool } from "./styling/candidate-pool";
import { makeStyleContext } from "./styling/style-context";
import type { StyleContext } from "./styling/style-context";
import type { WeatherBrief } from "./styling/weather";
import { addDays, makeCalendarDay, startOfDay } from "./support/calendar-day";
import type { CalendarDay } from "./support/calendar-day";
import type { Uuid } from "./support/wire";
import type { GarmentColor } from "./taxonomy/garment-color";
import type { GarmentCategory, GarmentFit, ItemStatus, Season, Vibe } from "./taxonomy/taxonomy";

/** Boston time, so day boundaries in tests match how the app is used. */
export const BOSTON = "America/New_York";

export const TEST_TODAY: CalendarDay = (() => {
  const day = makeCalendarDay(2026, 12, 7);
  if (day === null) throw new Error("unreachable");
  return day;
})();

const HOUR_MS = 3_600_000;

/** The repository root, found from this file (…/web/src/core/). */
export const REPOSITORY_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

export function newId(): Uuid {
  return randomUUID();
}

export function day(text: string): CalendarDay {
  const [year, month, dayOfMonth] = text.split("-").map(Number);
  const parsed = makeCalendarDay(year ?? 0, month ?? 0, dayOfMonth ?? 0);
  if (parsed === null) throw new Error(`bad day ${text}`);
  return parsed;
}

export function testItem(
  name: string,
  category: GarmentCategory,
  options: {
    readonly colors?: readonly GarmentColor[];
    readonly addedDaysAgo?: number;
    readonly status?: ItemStatus;
    readonly seasons?: readonly Season[];
    readonly singleShoe?: boolean;
    readonly id?: Uuid;
  } = {},
): Item {
  const id = options.id ?? newId();
  return makeItem({
    id,
    createdAt:
      startOfDay(addDays(TEST_TODAY, -(options.addedDaysAgo ?? 100)), BOSTON) + 12 * HOUR_MS,
    imagePath: `owner/items/${id}/original.jpg`,
    cutoutPath: `owner/items/${id}/cutout.png`,
    name,
    category,
    colors: options.colors ?? ["black"],
    seasons: options.seasons ?? [],
    status: options.status ?? "available",
    singleShoe: options.singleShoe ?? false,
  });
}

export function wornDaysAgo(days: number | null, item: Item, count = 1): WearStats {
  return {
    itemId: item.id,
    wearCount: days === null ? 0 : count,
    lastWornOn: days === null ? null : addDays(TEST_TODAY, -days),
  };
}

/** A fully tagged piece, added 200 days ago (StylingTests' `piece`). */
export function piece(
  name: string,
  category: GarmentCategory,
  options: {
    readonly sub?: string | null;
    readonly colors?: readonly GarmentColor[];
    readonly formality?: number | null;
    readonly warmth?: number | null;
    readonly fit?: GarmentFit | null;
    readonly vibes?: readonly Vibe[];
    readonly fabric?: string | null;
    readonly fitNotes?: string | null;
    readonly status?: ItemStatus;
    readonly seasons?: readonly Season[];
  } = {},
): Item {
  const id = newId();
  return makeItem({
    id,
    createdAt: startOfDay(addDays(TEST_TODAY, -200), BOSTON),
    imagePath: `owner/items/${id}/original.jpg`,
    cutoutPath: `owner/items/${id}/cutout.png`,
    name,
    category,
    subcategory: options.sub ?? null,
    colors: options.colors ?? ["black"],
    formality: options.formality === undefined ? 2 : options.formality,
    seasons: options.seasons ?? [],
    warmth: options.warmth === undefined ? 3 : options.warmth,
    fit: options.fit === undefined ? "regular" : options.fit,
    vibes: options.vibes ?? [],
    fabric: options.fabric ?? null,
    fitNotes: options.fitNotes ?? null,
    status: options.status ?? "available",
  });
}

/** A brief with a plain "low–high°" summary (truncated like Swift's `Int(_:)`). */
export function weather(low: number, high: number, wet = false, windy = false): WeatherBrief {
  return {
    lowC: low,
    highC: high,
    wet,
    windy,
    wetFrom: null,
    summary: `${Math.trunc(low)}–${Math.trunc(high)}°`,
  };
}

/** A pool over `items`, each worn `worn[id]` days ago (or never), in Boston on TEST_TODAY. */
export function pool(
  items: readonly Item[],
  options: {
    readonly worn?: ReadonlyMap<Uuid, number>;
    readonly context?: StyleContext;
    readonly profile?: FitProfile;
  } = {},
): CandidatePool {
  const stats = new Map<Uuid, WearStats>();
  for (const item of items) {
    const days = options.worn?.get(item.id);
    stats.set(item.id, {
      itemId: item.id,
      wearCount: days === undefined ? 0 : 1,
      lastWornOn: days === undefined ? null : addDays(TEST_TODAY, -days),
    });
  }
  return new CandidatePool({
    items,
    stats,
    today: TEST_TODAY,
    context: options.context ?? makeStyleContext(),
    profile: options.profile ?? EMPTY_FIT_PROFILE,
    timeZone: BOSTON,
  });
}

/** A small closet that can make several distinct looks. */
export function makeTestCloset() {
  const tee = piece("White tee", "top", {
    sub: "T-shirt",
    colors: ["white"],
    formality: 1,
    warmth: 2,
    vibes: ["minimal"],
    fabric: "cotton jersey",
  });
  const oxford = piece("Blue oxford", "top", {
    sub: "Oxford shirt",
    colors: ["light_blue"],
    formality: 3,
    vibes: ["prep", "classic"],
    fabric: "cotton oxford",
  });
  const knit = piece("Grey crewneck", "top", {
    sub: "Crewneck",
    colors: ["grey"],
    formality: 2,
    warmth: 4,
    vibes: ["minimal"],
    fabric: "merino wool",
  });
  const jeans = piece("Indigo jeans", "bottom", {
    sub: "Straight jeans",
    colors: ["indigo"],
    formality: 2,
    vibes: ["classic"],
    fabric: "denim",
  });
  const chinos = piece("Khaki chinos", "bottom", {
    sub: "Chinos",
    colors: ["khaki"],
    formality: 3,
    vibes: ["prep"],
    fabric: "cotton twill",
  });
  const wide = piece("Black wide trousers", "bottom", {
    sub: "Wide-leg trousers",
    colors: ["black"],
    formality: 3,
    fit: "relaxed",
    vibes: ["minimal"],
    fabric: "wool",
  });
  const sneakers = piece("White sneakers", "shoes", {
    sub: "Sneakers",
    colors: ["white"],
    formality: 2,
    vibes: ["minimal", "streetwear"],
    fabric: "leather",
  });
  const loafers = piece("Brown loafers", "shoes", {
    sub: "Loafers",
    colors: ["brown"],
    formality: 4,
    vibes: ["classic", "old_money"],
    fabric: "leather",
  });
  const coat = piece("Camel coat", "outerwear", {
    sub: "Overcoat",
    colors: ["camel"],
    formality: 4,
    warmth: 4,
    vibes: ["classic"],
    fabric: "wool",
  });
  const shell = piece("Navy rain shell", "outerwear", {
    sub: "Rain jacket",
    colors: ["navy"],
    formality: 2,
    warmth: 2,
    vibes: ["outdoor"],
    fabric: "nylon shell",
  });
  const all = [tee, oxford, knit, jeans, chinos, wide, sneakers, loafers, coat, shell];
  return { tee, oxford, knit, jeans, chinos, wide, sneakers, loafers, coat, shell, all };
}

/** Days-worn map for every item at `days`, with overrides. */
export function wornMap(
  items: readonly Item[],
  days: number,
  overrides: readonly (readonly [Item, number])[] = [],
): Map<Uuid, number> {
  const map = new Map<Uuid, number>(items.map((item) => [item.id, days]));
  for (const [item, value] of overrides) map.set(item.id, value);
  return map;
}
