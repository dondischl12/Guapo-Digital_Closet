import { itemKind } from "../looks/layering";
import { GARMENT_COLORS, colorLabel, type GarmentColor } from "../taxonomy/garment-color";
import { VIBES, vibeLabel } from "../taxonomy/taxonomy";
import { mentionsPhrase } from "./occasion";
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
      return 0.8;
    case "color":
    case "formality":
    case "cohesion":
      return 3;
    case "context":
      return 5;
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
const WEATHERPROOF = ["waxed", "gore", "shell", "rain", "waterproof"];

/**
 * Scores an outfit on the brief's rubric. Prioritize the brief, weather, fit and cohesion.
 * Wear history breaks close ties. Weather, occasion and
 * comfort are mostly hard filters (`CandidatePool`), with a soft score here
 * for the in-between cases.
 *
 * Every dimension is 0…1 and the total is their weighted mean, so scores
 * compare across looks of any size.
 */
export class OutfitRubric {
  private readonly requested: ReadonlySet<Vibe>;
  private readonly colors: readonly GarmentColor[];
  private readonly avoided: ReadonlySet<GarmentColor>;
  private readonly favored: ReadonlySet<Vibe>;
  private readonly bounds: ReturnType<typeof contextFormality>;
  constructor(
    readonly context: StyleContext,
    readonly preferences: FitPreferences,
    readonly idleDays: ReadonlyMap<Uuid, number>,
  ) {
    const text = context.request?.toLowerCase() ?? "";
    this.requested = new Set(text ? VIBES.filter((v) => mentionsPhrase(vibeLabel(v), text)) : []);
    this.colors = text ? GARMENT_COLORS.filter((c) => mentionsPhrase(colorLabel(c), text)) : [];
    this.avoided = new Set(
      text
        ? GARMENT_COLORS.filter((c) =>
            ["no ", "avoid ", "without ", "not "].some((p) =>
              mentionsPhrase(p + colorLabel(c), text),
            ),
          )
        : [],
    );
    this.favored = favoredVibes(context);
    this.bounds = contextFormality(context);
  }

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
      contrastScore = topColor === bottomColor ? 1 : 0.7 + 0.3 * Math.min(1, delta / 0.25);
    }

    const temperatures = new Set(
      accents.map(colorTemperature).filter((temperature) => temperature !== "neutral"),
    );
    const temperatureScore = temperatures.size > 1 ? 0.7 : 1;

    const palette = 0.5 * accentScore + 0.3 * contrastScore + 0.2 * temperatureScore;
    const prints = [pieces.outerwear, visibleTop, pieces.bottom, pieces.full_body]
      .map((i) => i?.pattern)
      .filter((p) => p && p !== "solid" && p !== "textured");
    const competing = prints.length > 1 && prints.some((p) => p !== "stripe" && p !== "plaid");
    return palette * (competing ? 0.35 : 1);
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
    const bounds = this.bounds;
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
    const favored = this.favored;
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
    const weatherScore = weather === null ? 1 : this.weatherFit(pieces, weather);
    return (
      weatherScore *
      this.#occasionFit(pieces) *
      this.#briefFit(pieces) *
      (wantsComfort(this.context) ? this.#comfortFit(pieces) : 1)
    );
  }

  #occasionFit(pieces: OutfitPieces): number {
    const top = pieces.layer ?? pieces.top;
    const kind = top && itemKind(top);
    if (!kind) return 1;
    const text = this.context.request?.toLowerCase() ?? "";
    const outer = pieces.outerwear && itemKind(pieces.outerwear);
    if (["errands", "groceries", "grocery"].some((word) => mentionsPhrase(word, text)))
      return pieces.layer && outer ? 0.35 : 1;
    if (this.context.occasion === "class" && !text) {
      if (outer === "coat" && (this.context.weather?.lowC ?? 0) >= 7) return 0.55;
      if (kind === "hood" && pieces.layer && !outer) return 1;
      return kind === "shirt" ? 0.8 : 0.94;
    }
    if (
      ["work", "interview", "date", "family_dinner"].includes(this.context.occasion) ||
      this.bounds.min >= 3
    ) {
      if (kind === "hood" && !mentionsPhrase("hoodie", text)) return 0.35;
      if (kind === "tee") return 0.78;
      if (kind === "knit" && outer === "jacket") return 1;
      return 0.95;
    }
    return 1;
  }

  #briefFit(pieces: OutfitPieces): number {
    const clothes = orderedPieces(pieces)
      .filter((p) => p.slot !== "accessory")
      .map((p) => p.item);
    let fit = 1;
    if (this.requested.size) {
      const hits = clothes.filter((i) => i.vibes.some((v) => this.requested.has(v))).length;
      fit *= hits === 0 ? 0.4 : Math.min(1, 0.8 + 0.1 * hits);
    } else if (this.favored.size) {
      const tagged = clothes.filter((i) => i.vibes.length);
      const misses = tagged.filter((i) => !i.vibes.some((v) => this.favored.has(v))).length;
      fit *= 1 - (0.28 * misses) / Math.max(1, tagged.length);
    }
    if (this.colors.length) {
      const hits = this.colors.filter((c) => clothes.some((i) => dominantColor(i) === c)).length;
      fit *= 0.5 + (0.5 * hits) / this.colors.length;
    }
    if (this.avoided.size && clothes.some((i) => i.colors.some((c) => this.avoided.has(c))))
      fit *= 0.05;
    if (this.context.occasion === "gym") {
      if (
        pieces.bottom &&
        OutfitRubric.mentions(pieces.bottom, ["jeans", "denim", "chino", "corduroy"])
      )
        fit *= 0.15;
      if (pieces.shoes && OutfitRubric.mentions(pieces.shoes, [...DRESS_SHOES, "boot", "sandal"]))
        fit *= 0.15;
    }
    if (
      this.bounds.min >= 3 &&
      clothes.some((i) => i.pattern === "graphic" || i.pattern === "camo")
    )
      fit *= 0.45;
    return fit;
  }

  /**
   * Warm enough without overheating, a layer when the day needs one, and
   * shoes that survive the rain. A layer over the top adds a step of warmth.
   */
  weatherFit(pieces: OutfitPieces, weather: WeatherBrief): number {
    const outer = pieces.outerwear;
    const base = pieces.full_body ?? pieces.top;
    const mid = pieces.layer;
    const low = weather.lowC;
    const target =
      low < 3 ? 8.5 : low < 7 ? 6.5 : low < 12 ? 4.8 : low < 17 ? 3.6 : low < 23 ? 2.5 : 1.5;
    const sleeves = base && OutfitRubric.mentions(base, ["long sleeve", "long-sleeve", "thermal"]);
    const baseHeat = (base?.warmth ?? 3) + (sleeves ? 0.5 : 0);
    const inside = baseHeat + (mid ? (mid.warmth ?? 3) - 0.5 : 0);
    const heat = inside + (outer ? (outer.warmth ?? 3) - 0.5 : 0);
    const tolerance = low < 7 ? 1.5 : 0.9;
    const miss = Math.max(0, Math.abs(heat - target) - tolerance);
    let score = Math.max(0.08, 1 - miss * 0.32);
    if (low >= 7 && mid && outer && (!base || itemKind(base) !== "base")) score *= 0.45;
    if (low < 7 && !outer) score *= 0.65;
    if (low < 8 && !mid && baseHeat < 4) score *= 0.85;
    if (weather.highC >= 18 && baseHeat > 3) score *= 0.65;
    if (weather.highC >= 24 && baseHeat > 2.5) score *= 0.6;
    if (weather.windy && !outer) score *= 0.75;
    if (weather.wet) {
      if (!outer) score *= 0.6;
      if (outer && !OutfitRubric.mentions(outer, WEATHERPROOF) && (outer.warmth ?? 3) <= 3)
        score *= 0.8;
      if (outer && OutfitRubric.mentions(outer, ["suede", "nubuck"])) score *= 0.2;
      if (pieces.shoes && OutfitRubric.mentions(pieces.shoes, THIRSTY_SHOES)) score *= 0.45;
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
