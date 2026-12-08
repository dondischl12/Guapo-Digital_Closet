import type { Look } from "../looks/look";
import { makeLook } from "../looks/look";
import type { Item } from "../models/item";
import { makeItem } from "../models/item";
import type { FitProfile, WearStats } from "../models/records";
import { addDays, startOfDay } from "../support/calendar-day";
import type { CalendarDay } from "../support/calendar-day";
import type { Uuid } from "../support/wire";
import type { GarmentColor } from "../taxonomy/garment-color";
import type {
  GarmentCategory,
  GarmentFit,
  GarmentPattern,
  ItemStatus,
  Season,
  Vibe,
} from "../taxonomy/taxonomy";

// A small, realistic closet for demo mode and tests. Ids are fixed so
// screenshots and tests are stable; dates are relative to `today` so "last
// worn 41 days ago" stays true whenever you open it.

/** Paths under this prefix have no real photo; the app draws a fabric-swatch placeholder. */
export const DEMO_PATH_PREFIX = "demo/";

export interface SampleClosetSnapshot {
  readonly items: readonly Item[];
  readonly stats: ReadonlyMap<Uuid, WearStats>;
  readonly fitProfile: FitProfile;
}

interface Spec {
  readonly id: Uuid;
  readonly name: string;
  readonly category: GarmentCategory;
  readonly subcategory: string;
  readonly colors: readonly GarmentColor[];
  readonly pattern: GarmentPattern;
  readonly formality: number;
  readonly warmth: number;
  readonly seasons: readonly Season[];
  readonly fit: GarmentFit;
  readonly vibes: readonly Vibe[];
  readonly fabric: string;
  readonly addedDaysAgo: number;
  readonly lastWornDaysAgo: number | null;
  readonly wearCount: number;
  readonly status?: ItemStatus;
  readonly singleShoe?: boolean;
}

// A table: one piece per entry.
const SPECS: readonly Spec[] = [
  {
    id: "0c0a7000-0000-4000-8000-000000000001",
    name: "Long charcoal coat",
    category: "outerwear",
    subcategory: "overcoat",
    colors: ["charcoal"],
    pattern: "solid",
    formality: 4,
    warmth: 5,
    seasons: ["fall", "winter"],
    fit: "relaxed",
    vibes: ["minimal", "tailored"],
    fabric: "wool blend",
    addedDaysAgo: 400,
    lastWornDaysAgo: 41,
    wearCount: 3,
  },
  {
    id: "0c0a7000-0000-4000-8000-000000000002",
    name: "Brown quarter-zip",
    category: "top",
    subcategory: "quarter-zip",
    colors: ["chocolate"],
    pattern: "solid",
    formality: 3,
    warmth: 4,
    seasons: ["fall", "winter"],
    fit: "regular",
    vibes: ["old_money", "classic"],
    fabric: "merino wool",
    addedDaysAgo: 300,
    lastWornDaysAgo: 6,
    wearCount: 9,
  },
  {
    id: "0c0a7000-0000-4000-8000-000000000003",
    name: "Grey wide-leg trousers",
    category: "bottom",
    subcategory: "wide-leg trousers",
    colors: ["grey"],
    pattern: "solid",
    formality: 4,
    warmth: 3,
    seasons: ["spring", "fall", "winter"],
    fit: "relaxed",
    vibes: ["tailored", "minimal"],
    fabric: "wool",
    addedDaysAgo: 280,
    lastWornDaysAgo: 3,
    wearCount: 12,
  },
  {
    id: "0c0a7000-0000-4000-8000-000000000004",
    name: "White sneakers",
    category: "shoes",
    subcategory: "sneakers",
    colors: ["white"],
    pattern: "solid",
    formality: 2,
    warmth: 2,
    seasons: ["spring", "summer", "fall"],
    fit: "regular",
    vibes: ["minimal", "streetwear"],
    fabric: "leather",
    addedDaysAgo: 500,
    lastWornDaysAgo: 1,
    wearCount: 22,
  },
  {
    id: "0c0a7000-0000-4000-8000-000000000005",
    name: "Suede boots",
    category: "shoes",
    subcategory: "chelsea boots",
    colors: ["brown"],
    pattern: "solid",
    formality: 3,
    warmth: 3,
    seasons: ["fall", "winter"],
    fit: "regular",
    vibes: ["classic", "workwear"],
    fabric: "suede",
    addedDaysAgo: 360,
    lastWornDaysAgo: 19,
    wearCount: 7,
    singleShoe: true,
  },
  {
    id: "0c0a7000-0000-4000-8000-000000000006",
    name: "Oatmeal crewneck",
    category: "top",
    subcategory: "crewneck",
    colors: ["oatmeal"],
    pattern: "textured",
    formality: 2,
    warmth: 4,
    seasons: ["fall", "winter"],
    fit: "relaxed",
    vibes: ["minimal", "classic"],
    fabric: "wool blend",
    addedDaysAgo: 90,
    lastWornDaysAgo: null,
    wearCount: 0,
  },
  {
    id: "0c0a7000-0000-4000-8000-000000000007",
    name: "Navy overshirt",
    category: "top",
    subcategory: "overshirt",
    colors: ["navy"],
    pattern: "solid",
    formality: 3,
    warmth: 3,
    seasons: ["spring", "fall"],
    fit: "regular",
    vibes: ["workwear", "smart_casual"],
    fabric: "cotton twill",
    addedDaysAgo: 220,
    lastWornDaysAgo: 33,
    wearCount: 5,
  },
  {
    id: "0c0a7000-0000-4000-8000-000000000008",
    name: "Indigo straight jeans",
    category: "bottom",
    subcategory: "jeans",
    colors: ["indigo"],
    pattern: "solid",
    formality: 2,
    warmth: 3,
    seasons: ["spring", "fall", "winter"],
    fit: "regular",
    vibes: ["classic", "workwear"],
    fabric: "denim",
    addedDaysAgo: 600,
    lastWornDaysAgo: 2,
    wearCount: 31,
  },
  {
    id: "0c0a7000-0000-4000-8000-000000000009",
    name: "Olive cargos",
    category: "bottom",
    subcategory: "cargos",
    colors: ["olive"],
    pattern: "solid",
    formality: 2,
    warmth: 3,
    seasons: ["spring", "fall"],
    fit: "relaxed",
    vibes: ["streetwear", "outdoor"],
    fabric: "cotton ripstop",
    addedDaysAgo: 150,
    lastWornDaysAgo: 58,
    wearCount: 2,
  },
  {
    id: "0c0a7000-0000-4000-8000-00000000000a",
    name: "Cream heavyweight tee",
    category: "top",
    subcategory: "t-shirt",
    colors: ["cream"],
    pattern: "solid",
    formality: 1,
    warmth: 2,
    seasons: ["spring", "summer", "fall"],
    fit: "oversized",
    vibes: ["minimal", "streetwear"],
    fabric: "heavyweight cotton",
    addedDaysAgo: 60,
    lastWornDaysAgo: 4,
    wearCount: 6,
    status: "laundry",
  },
  {
    id: "0c0a7000-0000-4000-8000-00000000000b",
    name: "Camel wool trench",
    category: "outerwear",
    subcategory: "trench coat",
    colors: ["camel"],
    pattern: "solid",
    formality: 4,
    warmth: 4,
    seasons: ["fall", "spring"],
    fit: "regular",
    vibes: ["old_money", "classic"],
    fabric: "wool gabardine",
    addedDaysAgo: 45,
    lastWornDaysAgo: null,
    wearCount: 0,
  },
  {
    id: "0c0a7000-0000-4000-8000-00000000000c",
    name: "Black penny loafers",
    category: "shoes",
    subcategory: "loafers",
    colors: ["black"],
    pattern: "solid",
    formality: 4,
    warmth: 2,
    seasons: ["spring", "summer", "fall", "winter"],
    fit: "regular",
    vibes: ["prep", "old_money"],
    fabric: "leather",
    addedDaysAgo: 330,
    lastWornDaysAgo: 72,
    wearCount: 4,
  },
  {
    id: "0c0a7000-0000-4000-8000-00000000000d",
    name: "Grey ribbed beanie",
    category: "accessory",
    subcategory: "beanie",
    colors: ["grey"],
    pattern: "textured",
    formality: 1,
    warmth: 4,
    seasons: ["fall", "winter"],
    fit: "regular",
    vibes: ["streetwear", "outdoor"],
    fabric: "wool",
    addedDaysAgo: 700,
    lastWornDaysAgo: 12,
    wearCount: 14,
  },
  {
    id: "0c0a7000-0000-4000-8000-00000000000e",
    name: "Black down puffer",
    category: "outerwear",
    subcategory: "puffer",
    colors: ["black"],
    pattern: "solid",
    formality: 2,
    warmth: 5,
    seasons: ["winter"],
    fit: "oversized",
    vibes: ["streetwear", "outdoor"],
    fabric: "nylon",
    addedDaysAgo: 800,
    lastWornDaysAgo: 9,
    wearCount: 40,
    status: "stored",
  },
];

/**
 * The sample closet as of `today`: pieces added at 9 am in `timeZone` on
 * their day, wear stats, and a fit profile.
 */
export function sampleCloset(today: CalendarDay, timeZone: string): SampleClosetSnapshot {
  const items: Item[] = [];
  const stats = new Map<Uuid, WearStats>();
  for (const spec of SPECS) {
    const folder = `${DEMO_PATH_PREFIX}items/${spec.id}`;
    items.push(
      makeItem({
        id: spec.id,
        createdAt: startOfDay(addDays(today, -spec.addedDaysAgo), timeZone) + 9 * 3_600_000,
        imagePath: `${folder}/original.jpg`,
        cutoutPath: `${folder}/cutout.png`,
        name: spec.name,
        category: spec.category,
        subcategory: spec.subcategory,
        colors: spec.colors,
        pattern: spec.pattern,
        formality: spec.formality,
        seasons: spec.seasons,
        warmth: spec.warmth,
        fit: spec.fit,
        vibes: spec.vibes,
        fabric: spec.fabric,
        fitNotes:
          spec.name === "Brown quarter-zip"
            ? "Hem sits high on me; best with high-rise bottoms."
            : null,
        status: spec.status ?? "available",
        singleShoe: spec.singleShoe ?? false,
      }),
    );
    stats.set(spec.id, {
      itemId: spec.id,
      wearCount: spec.wearCount,
      lastWornOn: spec.lastWornDaysAgo === null ? null : addDays(today, -spec.lastWornDaysAgo),
    });
  }
  return {
    items,
    stats,
    fitProfile: {
      heightCm: 183,
      notes: ["Long torso", "Prefer relaxed tops", "Size down in knitwear"],
      basePhotoPaths: [],
    },
  };
}

/** The mockup's look: coat, quarter-zip, wide-leg trousers, white sneakers. */
export const SIGNATURE_LOOK: Look = makeLook({
  outerwear: "0c0a7000-0000-4000-8000-000000000001",
  top: "0c0a7000-0000-4000-8000-000000000002",
  bottom: "0c0a7000-0000-4000-8000-000000000003",
  shoes: "0c0a7000-0000-4000-8000-000000000004",
});

/** Plausible cutout aspect ratios by category, for placeholder layout. */
export function placeholderAspectRatio(category: GarmentCategory): number {
  switch (category) {
    case "outerwear":
      return 0.78;
    case "top":
      return 1.05;
    case "bottom":
      return 0.52;
    case "full_body":
      return 0.48;
    case "shoes":
      return 1.7;
    case "accessory":
      return 1.2;
  }
}
