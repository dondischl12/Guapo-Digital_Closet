import { OUTFIT_SLOTS } from "../flat-lay/outfit-slot";
import type { OutfitSlot } from "../flat-lay/outfit-slot";
import type { Item } from "../models/item";
import { dominantColor } from "../models/item";
import type { Uuid } from "../support/wire";
import { colorLuminance, colorTemperature, isNeutralColor } from "../taxonomy/garment-color";
import type { GarmentFit, Vibe } from "../taxonomy/taxonomy";
import type { CandidatePool } from "./candidate-pool";
import type { FitPreferences, StyleContext } from "./style-context";
import { contextFormality, favoredVibes, fitOf, wantsComfort } from "./style-context";
import type { WeatherBrief } from "./weather";
import { layerWarmth, maxTopWarmth, minTopWarmthWithoutLayer, needsLayer } from "./weather";

export const RUBRIC_DIMENSIONS = [
  "silhouette",
  "personalFit",
  "freshness",
  "color",
  "formality",
  "cohesion",
  "texture",
  "context",
] as const;
export type RubricDimension = (typeof RUBRIC_DIMENSIONS)[number];

export function dimensionWeight(dimension: RubricDimension): number {
  switch (dimension) {
    case "silhouette":
    case "personalFit":
      return 3;
    case "freshness":
      return 2.5;
    case "color":
    case "formality":
    case "cohesion":
    case "context":
      return 2;
    case "texture":
      return 1;
  }
}

export interface RubricScore {
  /** Weighted mean of the dimensions, 0…1. */
  readonly total: number;
  readonly dimensions: Readonly<Record<RubricDimension, number>>;
}

/** Items by slot: what the rubric scores. */
export type OutfitPieces = Readonly<Partial<Record<OutfitSlot, Item>>>;

/** Top fit (rows) against the leg of the bottoms (columns). */
const PROPORTIONS: Readonly<Record<GarmentFit, { slim: number; regular: number; wide: number }>> = {
  slim: { slim: 1, regular: 0.9, wide: 0.55 },
  regular: { slim: 0.85, regular: 0.9, wide: 0.8 },
  relaxed: { slim: 0.6, regular: 0.85, wide: 0.95 },
  oversized: { slim: 0.35, regular: 0.6, wide: 1 },
  cropped: { slim: 0.7, regular: 0.85, wide: 1 },
};

const CLUSTERS: readonly ReadonlySet<Vibe>[] = [
  new Set(["minimal", "classic", "tailored", "old_money", "prep", "smart_casual"]),
  new Set(["streetwear", "y2k", "grunge", "edgy", "athleisure"]),
  new Set(["workwear", "outdoor", "vintage"]),
  new Set(["bohemian", "vintage"]),
];

export type Surface =
  "knit" | "denim" | "leather" | "technical" | "woven" | "linen" | "fleece" | "silk";

const SURFACES: readonly (readonly [Surface, readonly string[]])[] = [
  ["denim", ["denim", "jean"]],
  ["leather", ["leather", "suede"]],
  ["technical", ["nylon", "polyester", "gore", "shell", "puffer", "down"]],
  ["fleece", ["fleece", "sherpa"]],
  ["linen", ["linen"]],
  ["silk", ["silk", "satin"]],
  [
    "knit",
    ["knit", "wool", "merino", "cashmere", "rib", "sweater", "crewneck", "cardigan", "jersey"],
  ],
  [
    "woven",
    ["cotton", "twill", "canvas", "ripstop", "poplin", "oxford", "gabardine", "chino", "corduroy"],
  ],
];

const DRESS_SHOES = ["oxford", "derby", "derbies", "loafer", "brogue", "monk", "heel", "pump"];
const STIFF_FABRICS = [
  "raw denim",
  "rigid",
  "selvedge",
  "leather trouser",
  "leather pant",
  "tweed",
];
const THIRSTY_SHOES = ["suede", "canvas", "mesh"];
const WEATHERPROOF = ["nylon", "gabardine", "waxed", "gore", "shell", "rain", "parka", "puffer"];

/**
 * Scores an outfit on the brief's rubric. Silhouette, personal fit and
 * freshness weigh most, because they decide whether you actually wear it;
 * color, formality and cohesion next; texture least. Weather, occasion and
 * comfort are mostly hard filters (`CandidatePool`), with a soft score here
 * for the in-between cases.
 *
 * Every dimension is 0…1 and the total is their weighted mean, so scores
 * compare across looks of any size.
 */
export class OutfitRubric {
  constructor(
    readonly context: StyleContext,
    readonly preferences: FitPreferences,
    readonly idleDays: ReadonlyMap<Uuid, number>,
  ) {}

  static fromPool(pool: CandidatePool): OutfitRubric {
    return new OutfitRubric(pool.context, pool.preferences, pool.idleDaysById);
  }

  score(pieces: OutfitPieces): RubricScore {
    const dimensions: Record<RubricDimension, number> = {
      silhouette: this.silhouette(pieces),
      personalFit: this.personalFit(pieces),
      freshness: this.freshness(pieces),
      color: this.color(pieces),
      formality: this.formality(pieces),
      cohesion: this.cohesion(pieces),
      texture: this.texture(pieces),
      context: this.contextFit(pieces),
    };
    // Summed in a fixed order, so the last bits of the float sum (and so
    // near-ties) come out the same every time.
    let weighted = 0;
    let totalWeight = 0;
    for (const dimension of RUBRIC_DIMENSIONS) {
      weighted += dimensions[dimension] * dimensionWeight(dimension);
    }
    for (const dimension of RUBRIC_DIMENSIONS) totalWeight += dimensionWeight(dimension);
    return { total: weighted / totalWeight, dimensions };
  }

  // MARK: Silhouette and proportion

  /**
   * Volume balance: wide legs with a boxy or cropped top, slim with slim,
   * oversized only when every piece commits to it. The top that shows is
   * the layer when there is one.
   */
  silhouette(pieces: OutfitPieces): number {
    if (pieces.full_body !== undefined) return 0.9;
    const top = OutfitRubric.visibleTop(pieces);
    const bottom = pieces.bottom;
    if (top === undefined || bottom === undefined || top.fit === null) return 0.75;
    const row = PROPORTIONS[top.fit];
    const sub = bottom.subcategory?.toLowerCase() ?? "";
    if (
      sub.includes("wide") ||
      sub.includes("baggy") ||
      bottom.fit === "relaxed" ||
      bottom.fit === "oversized"
    ) {
      return row.wide;
    }
    return bottom.fit === "slim" ? row.slim : row.regular;
  }

  // MARK: Personal fit

  personalFit(pieces: OutfitPieces): number {
    let product = 1;
    for (const { item } of orderedPieces(pieces)) product *= fitOf(this.preferences, item).factor;
    return product;
  }

  // MARK: Freshness

  /**
   * Favors pieces that have waited: the longest-waiting piece counts as
   * much as the average, so one rediscovered piece lifts a look.
   */
  freshness(pieces: OutfitPieces): number {
    const values = orderedPieces(pieces).map(({ item }) =>
      Math.min(1, (this.idleDays.get(item.id) ?? 0) / 45),
    );
    if (values.length === 0) return 0;
    const best = Math.max(...values);
    let sum = 0;
    for (const value of values) sum += value;
    return 0.5 * best + 0.5 * (sum / values.length);
  }

  // MARK: Color

  /**
   * A neutral base with at most one accent, some light–dark contrast
   * between top and bottom, and accents that agree on warm vs cool.
   */
  color(pieces: OutfitPieces): number {
    const dominant = orderedPieces(pieces)
      .filter(({ slot }) => slot !== "accessory")
      .flatMap(({ item }) => {
        const color = dominantColor(item);
        return color === null ? [] : [color];
      });
    if (dominant.length === 0) return 0.75;

    const accents = dominant.filter((color) => !isNeutralColor(color));
    let accentScore: number;
    switch (accents.length) {
      case 0:
        accentScore = 0.95;
        break;
      case 1:
        accentScore = 1;
        break;
      case 2:
        accentScore = new Set(accents).size === 1 ? 0.85 : 0.6;
        break;
      default:
        accentScore = 0.3;
    }

    let contrastScore = 1.0;
    const visibleTop = OutfitRubric.visibleTop(pieces);
    const topColor = visibleTop === undefined ? null : dominantColor(visibleTop);
    const bottomColor = pieces.bottom === undefined ? null : dominantColor(pieces.bottom);
    if (topColor !== null && bottomColor !== null) {
      const delta = Math.abs(colorLuminance(topColor) - colorLuminance(bottomColor));
      contrastScore = 0.7 + 0.3 * Math.min(1, delta / 0.25);
    }

    const temperatures = new Set(
      accents.map(colorTemperature).filter((temperature) => temperature !== "neutral"),
    );
    const temperatureScore = temperatures.size > 1 ? 0.7 : 1;

    return 0.5 * accentScore + 0.3 * contrastScore + 0.2 * temperatureScore;
  }

  // MARK: Formality coherence

  /** Within one step, or one deliberate high–low piece; and near the occasion's range. */
  formality(pieces: OutfitPieces): number {
    const levels = orderedPieces(pieces)
      .filter(({ slot }) => slot !== "accessory")
      .flatMap(({ item }) => (item.formality === null ? [] : [item.formality]));
    if (levels.length === 0) return 0.8;
    const low = Math.min(...levels);
    const high = Math.max(...levels);
    let score: number;
    switch (high - low) {
      case 0:
        score = 1;
        break;
      case 1:
        score = 0.95;
        break;
      case 2: {
        // One piece out on its own (a tailored trouser with a hoodie) reads as intent.
        const count = (level: number) => levels.filter((value) => value === level).length;
        score = count(low) === 1 || count(high) === 1 ? 0.75 : 0.5;
        break;
      }
      default:
        score = 0.2;
    }
    const bounds = contextFormality(this.context);
    const mean = levels.reduce((sum, level) => sum + level, 0) / levels.length;
    const outside = Math.max(0, bounds.min - mean, mean - bounds.max);
    return score * Math.max(0.4, 1 - 0.25 * outside);
  }

  // MARK: Aesthetic cohesion

  /** Pieces share a vibe cluster; the shoes anchor it, so their pairings count more. */
  cohesion(pieces: OutfitPieces): number {
    const entries = orderedPieces(pieces).filter(({ item }) => item.vibes.length > 0);
    if (entries.length < 2) return 0.8;
    let total = 0;
    let weights = 0;
    entries.forEach((first, index) => {
      for (const second of entries.slice(index + 1)) {
        const a = new Set(first.item.vibes);
        const b = new Set(second.item.vibes);
        let pair: number;
        if (intersects(a, b)) {
          pair = 1;
        } else if (CLUSTERS.some((cluster) => intersects(cluster, a) && intersects(cluster, b))) {
          pair = 0.75;
        } else {
          pair = 0.35;
        }
        const weight = first.slot === "shoes" || second.slot === "shoes" ? 1.5 : 1;
        total += pair * weight;
        weights += weight;
      }
    });
    let score = total / weights;
    const favored = favoredVibes(this.context);
    if (
      favored.size > 0 &&
      orderedPieces(pieces).some(({ item }) => item.vibes.some((vibe) => favored.has(vibe)))
    ) {
      score = Math.min(1, score + 0.08);
    }
    return score;
  }

  // MARK: Texture and fabric

  /** The surface a piece reads as, from its fabric and subcategory; null when nothing says. */
  static surface(item: Item): Surface | null {
    const text = `${item.fabric ?? ""} ${item.subcategory ?? ""}`.toLowerCase();
    const entry = SURFACES.find(([, words]) => words.some((word) => text.includes(word)));
    return entry === undefined ? null : entry[0];
  }

  /**
   * Mixed surfaces (knit with denim with leather) beat one surface head to
   * toe; fabric weight should suit the day.
   */
  texture(pieces: OutfitPieces): number {
    const clothes = (["outerwear", "layer", "top", "bottom", "full_body"] as const).flatMap(
      (slot) => {
        const item = pieces[slot];
        return item === undefined ? [] : [item];
      },
    );
    const surfaces = clothes.flatMap((item) => {
      const surface = OutfitRubric.surface(item);
      return surface === null ? [] : [surface];
    });
    let score: number;
    if (surfaces.length < 2) score = 0.8;
    else score = new Set(surfaces).size >= 2 ? 1 : 0.65;
    const weather = this.context.weather;
    if (weather !== null) {
      if (weather.lowC < 12 && surfaces.includes("linen")) score *= 0.6;
      if (weather.highC > 24 && clothes.some((item) => (item.warmth ?? 3) >= 4)) score *= 0.6;
    }
    return score;
  }

  // MARK: Context

  contextFit(pieces: OutfitPieces): number {
    const weather = this.context.weather;
    const weatherScore = weather === null ? 1 : this.#weatherFit(pieces, weather);
    return weatherScore * (wantsComfort(this.context) ? this.#comfortFit(pieces) : 1);
  }

  /**
   * Warm enough without overheating, a layer when the day needs one, and
   * shoes that survive the rain. A layer over the top adds a step of warmth.
   */
  #weatherFit(pieces: OutfitPieces, weather: WeatherBrief): number {
    let score = 1.0;
    const topWarmth = (pieces.full_body ?? pieces.top)?.warmth ?? 3;
    const midLayer = pieces.layer;
    const baseWarmth =
      midLayer === undefined
        ? topWarmth
        : Math.min(5, Math.max(topWarmth, midLayer.warmth ?? 3) + 1);
    if (midLayer !== undefined && weather.lowC >= 20) score *= 0.5;
    // A cold day wants something warm under the coat as well.
    if (
      weather.lowC < 8 &&
      pieces.full_body === undefined &&
      midLayer === undefined &&
      topWarmth < 4
    ) {
      score *= 0.85;
    }
    const layer = pieces.outerwear;
    if (layer !== undefined) {
      const warmth = layer.warmth ?? 3;
      const wanted = layerWarmth(weather);
      if (!needsLayer(weather)) {
        score *= warmth >= 3 ? 0.5 : 0.85;
      } else if (warmth < wanted.min) {
        score *= 0.6;
      } else if (warmth > wanted.max) {
        score *= 0.7;
      }
      if (weather.wet && OutfitRubric.mentions(layer, WEATHERPROOF))
        score = Math.min(1, score * 1.1);
    } else if (needsLayer(weather)) {
      score *= baseWarmth >= minTopWarmthWithoutLayer(weather) ? 0.75 : 0.35;
    }
    if (baseWarmth > maxTopWarmth(weather)) score *= 0.6;
    const shoes = pieces.shoes;
    if (weather.wet && shoes !== undefined && OutfitRubric.mentions(shoes, THIRSTY_SHOES)) {
      score *= 0.7;
    }
    return score;
  }

  /** "Long day on my feet": no dress shoes, nothing stiff. */
  #comfortFit(pieces: OutfitPieces): number {
    let score = 1.0;
    const shoes = pieces.shoes;
    if (
      shoes !== undefined &&
      (OutfitRubric.mentions(shoes, DRESS_SHOES) || (shoes.formality ?? 0) >= 4)
    ) {
      score *= 0.6;
    }
    if (orderedPieces(pieces).some(({ item }) => OutfitRubric.mentions(item, STIFF_FABRICS))) {
      score *= 0.85;
    }
    return score;
  }

  /** The top you see: the layer over the top when there is one. */
  static visibleTop(pieces: OutfitPieces): Item | undefined {
    return pieces.layer ?? pieces.top;
  }

  /** Whether the piece's fabric, subcategory or name mentions any of `words`. */
  static mentions(item: Item, words: readonly string[]): boolean {
    const text = `${item.fabric ?? ""} ${item.subcategory ?? ""} ${item.name}`.toLowerCase();
    return words.some((word) => text.includes(word));
  }
}

/** Pieces in slot order, so every sum and product runs the same way each time. */
export function orderedPieces(
  pieces: OutfitPieces,
): { readonly slot: OutfitSlot; readonly item: Item }[] {
  return OUTFIT_SLOTS.flatMap((slot) => {
    const item = pieces[slot];
    return item === undefined ? [] : [{ slot, item }];
  });
}

function intersects<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  for (const value of a) if (b.has(value)) return true;
  return false;
}
