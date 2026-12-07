/**
 * Typed access to taxonomy.json, the closet vocabulary shared by the Edge
 * Functions, the database CHECK constraints and the iOS app.
 */
import taxonomy from "./taxonomy.json" with { type: "json" };

type NonEmpty<T> = readonly [T, ...T[]];

function ids<T extends { id: string }>(entries: readonly T[], field: string): NonEmpty<string> {
  const out = entries.map((entry) => entry.id);
  if (out.length === 0) throw new Error(`taxonomy.${field} is empty`);
  return out as unknown as NonEmpty<string>;
}

export const TAXONOMY_VERSION: number = taxonomy.version;

export const CATEGORY_IDS: NonEmpty<string> = ids(taxonomy.categories, "categories");
export const PATTERN_IDS: NonEmpty<string> = ids(taxonomy.patterns, "patterns");
export const FIT_IDS: NonEmpty<string> = ids(taxonomy.fits, "fits");
export const SEASON_IDS: NonEmpty<string> = ids(taxonomy.seasons, "seasons");
export const STATUS_IDS: NonEmpty<string> = ids(taxonomy.statuses, "statuses");
export const VIBE_IDS: NonEmpty<string> = ids(taxonomy.vibes, "vibes");
export const COLOR_IDS: NonEmpty<string> = ids(taxonomy.colors, "colors");
/** What you're dressing for: style's context and the occasion CHECKs on outfits and fit_checks. */
export const OCCASION_IDS: NonEmpty<string> = ids(taxonomy.occasions, "occasions");

/** Suggested subcategories per category, used to steer the tagger. */
export const SUBCATEGORIES: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  taxonomy.categories.map((category) => [category.id, category.subcategories]),
);

export interface ColorEntry {
  readonly id: string;
  readonly label: string;
  readonly hex: string;
  readonly temperature: "warm" | "cool" | "neutral";
  readonly neutral: boolean;
}

export const COLORS: readonly ColorEntry[] = taxonomy.colors as readonly ColorEntry[];

export const VIBES: readonly { readonly id: string; readonly label: string }[] = taxonomy.vibes;

export const OCCASIONS: readonly { readonly id: string; readonly label: string }[] =
  taxonomy.occasions;

export const RAW_TAXONOMY: typeof taxonomy = taxonomy;
