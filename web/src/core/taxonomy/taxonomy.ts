// The closet vocabulary. The ids are the wire and database ids defined in
// supabase/functions/_shared/taxonomy.json; the unions below mirror GuapoCore's
// Swift enums (same cases, same order), and taxonomy-contract.test.ts fails if
// they drift from that file. Labels and subcategories are read from the JSON,
// so there is one copy of the words.

import taxonomy from "@shared/taxonomy.json";
import type { OutfitSlot } from "../flat-lay/outfit-slot";
import type { CalendarDay } from "../support/calendar-day";
import { calendarDayParts } from "../support/calendar-day";

export const GARMENT_CATEGORIES = [
  "top",
  "bottom",
  "outerwear",
  "shoes",
  "accessory",
  "full_body",
] as const;
export type GarmentCategory = (typeof GARMENT_CATEGORIES)[number];

export const GARMENT_PATTERNS = [
  "solid",
  "stripe",
  "plaid",
  "graphic",
  "floral",
  "print",
  "camo",
  "colorblock",
  "textured",
] as const;
export type GarmentPattern = (typeof GARMENT_PATTERNS)[number];

export const GARMENT_FITS = ["slim", "regular", "relaxed", "oversized", "cropped"] as const;
export type GarmentFit = (typeof GARMENT_FITS)[number];

export const SEASONS = ["spring", "summer", "fall", "winter"] as const;
export type Season = (typeof SEASONS)[number];

export const ITEM_STATUSES = ["available", "laundry", "stored"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const VIBES = [
  "minimal",
  "classic",
  "prep",
  "old_money",
  "tailored",
  "smart_casual",
  "streetwear",
  "workwear",
  "athleisure",
  "outdoor",
  "vintage",
  "edgy",
  "grunge",
  "bohemian",
  "y2k",
] as const;
export type Vibe = (typeof VIBES)[number];

/** An inclusive integer range, like Swift's `ClosedRange<Int>` (and the wire's `{min, max}`). */
export interface IntRange {
  readonly min: number;
  readonly max: number;
}

export function rangeContains(range: IntRange, value: number): boolean {
  return value >= range.min && value <= range.max;
}

/**
 * `{ id → entry }` for the ids this build knows, read from taxonomy.json.
 * Throws at load if the file lacks one, so a drifted vocabulary fails loudly
 * instead of showing blank labels.
 */
export function taxonomyTable<const Id extends string, Entry extends { readonly id: string }>(
  ids: readonly Id[],
  entries: readonly Entry[],
  field: string,
): Readonly<Record<Id, Entry>> {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const table: Partial<Record<Id, Entry>> = {};
  for (const id of ids) {
    const entry = byId.get(id);
    if (entry === undefined) throw new Error(`taxonomy.json has no ${field} "${id}"`);
    table[id] = entry;
  }
  return table as Record<Id, Entry>;
}

const categories = taxonomyTable(GARMENT_CATEGORIES, taxonomy.categories, "category");
const patterns = taxonomyTable(GARMENT_PATTERNS, taxonomy.patterns, "pattern");
const fits = taxonomyTable(GARMENT_FITS, taxonomy.fits, "fit");
const seasons = taxonomyTable(SEASONS, taxonomy.seasons, "season");
const statuses = taxonomyTable(ITEM_STATUSES, taxonomy.statuses, "status");
const vibes = taxonomyTable(VIBES, taxonomy.vibes, "vibe");

// MARK: Categories

export function categoryLabel(category: GarmentCategory): string {
  return categories[category].label;
}

/** Plural form used by tabs and filters ("Tops", "Bottoms"). */
export function categoryPluralLabel(category: GarmentCategory): string {
  switch (category) {
    case "top":
      return "Tops";
    case "bottom":
      return "Bottoms";
    case "outerwear":
      return "Outerwear";
    case "shoes":
      return "Shoes";
    case "accessory":
      return "Accessories";
    case "full_body":
      return "Full looks";
  }
}

/** From taxonomy.json; the tag form offers these as quick picks. */
export function suggestedSubcategories(category: GarmentCategory): readonly string[] {
  return categories[category].subcategories;
}

/** The flat-lay / outfit slot this category occupies. */
export function categorySlot(category: GarmentCategory): OutfitSlot {
  switch (category) {
    case "top":
      return "top";
    case "bottom":
      return "bottom";
    case "outerwear":
      return "outerwear";
    case "shoes":
      return "shoes";
    case "accessory":
      return "accessory";
    case "full_body":
      return "full_body";
  }
}

// MARK: Other lists

export function patternLabel(pattern: GarmentPattern): string {
  return patterns[pattern].label;
}

export function fitLabel(fit: GarmentFit): string {
  return fits[fit].label;
}

export function seasonLabel(season: Season): string {
  return seasons[season].label;
}

/** Northern-hemisphere meteorological season for a day (Dec–Feb is winter). */
export function currentSeason(day: CalendarDay): Season {
  const { month } = calendarDayParts(day);
  if (month >= 3 && month <= 5) return "spring";
  if (month >= 6 && month <= 8) return "summer";
  if (month >= 9 && month <= 11) return "fall";
  return "winter";
}

export function statusLabel(status: ItemStatus): string {
  return statuses[status].label;
}

export function vibeLabel(vibe: Vibe): string {
  return vibes[vibe].label;
}

// MARK: Scales

/** Formality 1–5 as the tagger defines it. */
export const FORMALITY_RANGE: IntRange = { min: 1, max: 5 };

export function formalityLabel(value: number): string {
  switch (value) {
    case 1:
      return "Athletic, lounge";
    case 2:
      return "Casual";
    case 3:
      return "Smart casual";
    case 4:
      return "Dressy";
    case 5:
      return "Formal";
    default:
      return "—";
  }
}

/** Warmth 1–5 as the tagger defines it. */
export const WARMTH_RANGE: IntRange = { min: 1, max: 5 };

export function warmthLabel(value: number): string {
  switch (value) {
    case 1:
      return "Hot weather";
    case 2:
      return "Light";
    case 3:
      return "Mid-weight";
    case 4:
      return "Warm";
    case 5:
      return "Heavy winter";
    default:
      return "—";
  }
}
