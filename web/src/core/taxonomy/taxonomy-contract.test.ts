// The TypeScript unions must match supabase/functions/_shared/taxonomy.json,
// the same file the Edge Functions validate against, the database CHECKs are
// tested against, and GuapoCore's Swift enums are tested against. One
// vocabulary, four languages, zero drift.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { slotCategory } from "../flat-lay/outfit-slot";
import { OCCASIONS, occasionLabel } from "../styling/occasion";
import { REPOSITORY_ROOT } from "../test-support";
import {
  colorHexString,
  colorLabel,
  colorTemperature,
  GARMENT_COLORS,
  isNeutralColor,
} from "./garment-color";
import {
  categoryLabel,
  categorySlot,
  fitLabel,
  GARMENT_CATEGORIES,
  GARMENT_FITS,
  GARMENT_PATTERNS,
  ITEM_STATUSES,
  patternLabel,
  seasonLabel,
  SEASONS,
  statusLabel,
  suggestedSubcategories,
  vibeLabel,
  VIBES,
} from "./taxonomy";

interface Entry {
  readonly id: string;
  readonly label: string;
  readonly hex?: string;
  readonly temperature?: string;
  readonly neutral?: boolean;
  readonly subcategories?: readonly string[];
}

interface TaxonomyFile {
  readonly categories: readonly Entry[];
  readonly patterns: readonly Entry[];
  readonly fits: readonly Entry[];
  readonly seasons: readonly Entry[];
  readonly statuses: readonly Entry[];
  readonly vibes: readonly Entry[];
  readonly colors: readonly Entry[];
  readonly occasions: readonly Entry[];
}

// Read from disk rather than imported, so this checks the file as it is, not
// what the bundler made of it.
const taxonomy = JSON.parse(
  readFileSync(join(REPOSITORY_ROOT, "supabase/functions/_shared/taxonomy.json"), "utf8"),
) as TaxonomyFile;

const ids = (entries: readonly Entry[]) => entries.map((entry) => entry.id);
const labels = (entries: readonly Entry[]) => entries.map((entry) => entry.label);

describe("Taxonomy contract", () => {
  it("categories match", () => {
    expect([...GARMENT_CATEGORIES]).toEqual(ids(taxonomy.categories));
    expect(GARMENT_CATEGORIES.map(categoryLabel)).toEqual(labels(taxonomy.categories));
  });

  it("subcategories match", () => {
    for (const category of GARMENT_CATEGORIES) {
      const entry = taxonomy.categories.find((candidate) => candidate.id === category);
      expect(suggestedSubcategories(category), category).toEqual(entry?.subcategories);
    }
  });

  it("patterns, fits, seasons, statuses and vibes match", () => {
    expect([...GARMENT_PATTERNS]).toEqual(ids(taxonomy.patterns));
    expect([...GARMENT_FITS]).toEqual(ids(taxonomy.fits));
    expect([...SEASONS]).toEqual(ids(taxonomy.seasons));
    expect([...ITEM_STATUSES]).toEqual(ids(taxonomy.statuses));
    expect([...VIBES]).toEqual(ids(taxonomy.vibes));
    expect(GARMENT_PATTERNS.map(patternLabel)).toEqual(labels(taxonomy.patterns));
    expect(GARMENT_FITS.map(fitLabel)).toEqual(labels(taxonomy.fits));
    expect(SEASONS.map(seasonLabel)).toEqual(labels(taxonomy.seasons));
    expect(ITEM_STATUSES.map(statusLabel)).toEqual(labels(taxonomy.statuses));
    expect(VIBES.map(vibeLabel)).toEqual(labels(taxonomy.vibes));
  });

  it("colors match, including swatches and temperature", () => {
    expect([...GARMENT_COLORS]).toEqual(ids(taxonomy.colors));
    for (const entry of taxonomy.colors) {
      const color = GARMENT_COLORS.find((candidate) => candidate === entry.id);
      expect(color, entry.id).toBeDefined();
      if (color === undefined) continue;
      expect(colorHexString(color), `${entry.id} hex`).toBe(entry.hex);
      expect(colorTemperature(color), `${entry.id} temperature`).toBe(entry.temperature);
      expect(isNeutralColor(color), `${entry.id} neutral`).toBe(entry.neutral);
      expect(colorLabel(color), `${entry.id} label`).toBe(entry.label);
    }
  });

  it("occasions match", () => {
    expect([...OCCASIONS]).toEqual(ids(taxonomy.occasions));
    expect(OCCASIONS.map(occasionLabel)).toEqual(labels(taxonomy.occasions));
  });

  it("every category maps to its own slot", () => {
    for (const category of GARMENT_CATEGORIES) {
      expect(slotCategory(categorySlot(category))).toBe(category);
    }
  });
});
