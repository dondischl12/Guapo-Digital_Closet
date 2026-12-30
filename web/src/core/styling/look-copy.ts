import { STALE_AFTER_DAYS } from "../closet/freshness";
import type { Item } from "../models/item";
import { dominantColor } from "../models/item";
import { clip, roundHalfAwayFromZero } from "../support/text";
import {
  colorLabel,
  colorLuminance,
  colorTemperature,
  isNeutralColor,
} from "../taxonomy/garment-color";
import { categoryLabel, VIBES, vibeLabel } from "../taxonomy/taxonomy";
import type { Vibe } from "../taxonomy/taxonomy";
import type { CandidatePool } from "./candidate-pool";
import type { Occasion } from "./occasion";
import type { OutfitPieces, RubricScore } from "./outfit-rubric";
import { OutfitRubric, orderedPieces } from "./outfit-rubric";
import type { StyleContext } from "./style-context";
import { needsLayer, weatherRangeLabel } from "./weather";

// Names and reasons for looks built on the device (offline, demo mode, or
// when the stylist model is unavailable), in the same voice as the model's:
// plain, specific, a little warm, never cute.

// MARK: Names

/**
 * "The quiet layer", "The rust edit", "The dark silhouette". A name in
 * `taken` gets another noun ("The quiet mix") so a set of looks reads as three.
 */
export function lookName(items: readonly Item[], taken: ReadonlySet<string> = new Set()): string {
  if (items.length === 0) return "Today's look";
  let nouns: readonly [string, string, string];
  if (items.some((item) => item.category === "outerwear")) {
    nouns = ["layer", "cover", "outer edit"];
  } else if (items.some((item) => item.category === "full_body")) {
    nouns = ["silhouette", "line", "column"];
  } else {
    nouns = ["edit", "mix", "pairing"];
  }
  const adjective = nameAdjective(items);
  const names = [...nouns, "contrast", "base", "combination"].map(
    (noun) => `The ${adjective} ${noun}`,
  );
  return names.find((name) => !taken.has(name)) ?? `The ${adjective} ${nouns[0]}`;
}

function nameAdjective(items: readonly Item[]): string {
  const colors = items.flatMap((item) => {
    const color = dominantColor(item);
    return color === null ? [] : [color];
  });
  const accents = colors.filter((color) => !isNeutralColor(color));
  const [accent] = accents;
  if (accents.length === 1 && accent !== undefined) return colorLabel(accent).toLowerCase();
  if (accents.length > 1) return "bold";
  const temperatures = new Set(
    colors.map(colorTemperature).filter((temperature) => temperature !== "neutral"),
  );
  if (temperatures.size <= 1) {
    return colors.every((color) => colorLuminance(color) < 0.2) ? "dark" : "tonal";
  }
  return "quiet";
}

// MARK: Reasons

/**
 * One or two short sentences, at most 160 characters: the longest-waiting
 * piece if one has waited, else what the look gets right, then what it
 * does about the weather.
 */
export function lookReason(pieces: OutfitPieces, pool: CandidatePool): string {
  const ordered = orderedPieces(pieces);
  if (ordered.length === 0) return "";
  const score = OutfitRubric.fromPool(pool).score(pieces);
  const sentences: string[] = [];
  const waiting = longestWaiting(pieces, pool);
  if (
    !pool.context.rediscover &&
    pieces.top?.pattern === "graphic" &&
    pieces.bottom?.pattern === "solid" &&
    !pieces.layer
  ) {
    sentences.push("Keep the graphic in view. The solid bottom gives it room.");
  } else if (waiting !== null) {
    const noun = garmentNoun(waiting.item);
    const verb = isPlural(noun) ? "have" : "has";
    sentences.push(`The ${noun} ${verb} waited ${duration(waiting.days)} for this.`);
  } else {
    const strength = lookStrength(pieces, score, pool.context);
    if (strength !== null) sentences.push(strength);
  }
  const weather = weatherLine(pieces, pool.context);
  if (weather !== null) sentences.push(weather);
  if (sentences.length === 0) {
    sentences.push("Try the base on first, then check where the hem meets the shoes.");
  }
  let text = "";
  for (const sentence of sentences) {
    if (text === "") text = sentence;
    else if (text.length + 1 + sentence.length <= 160) text += ` ${sentence}`;
  }
  return clip(text, 160);
}

function longestWaiting(
  pieces: OutfitPieces,
  pool: CandidatePool,
): { readonly item: Item; readonly days: number } | null {
  // The first of equal waits, in slot order, as Swift's `max(by:)` keeps it.
  let longest: Item | null = null;
  for (const { item } of orderedPieces(pieces)) {
    if (longest === null || pool.idleDays(longest) < pool.idleDays(item)) longest = item;
  }
  if (longest === null) return null;
  const days = pool.idleDays(longest);
  return days >= STALE_AFTER_DAYS ? { item: longest, days } : null;
}

function lookStrength(
  pieces: OutfitPieces,
  score: RubricScore,
  context: StyleContext,
): string | null {
  const top = OutfitRubric.visibleTop(pieces);
  const bottom = pieces.bottom;
  if (top !== undefined && bottom !== undefined && score.dimensions.silhouette >= 0.95) {
    return `The ${garmentNoun(bottom)} and ${garmentNoun(top)} balance each other's shape.`;
  }
  const accents = orderedPieces(pieces).flatMap(({ item }) => {
    const color = dominantColor(item);
    return color === null || isNeutralColor(color) ? [] : [color];
  });
  const [accent] = accents;
  if (accents.length === 1 && accent !== undefined && score.dimensions.color >= 0.9) {
    return `Neutrals, with ${colorLabel(accent).toLowerCase()} as the one accent.`;
  }
  if (context.occasion !== "everyday" && score.dimensions.formality >= 0.9) {
    return `Pitched right for ${occasionPhrase(context.occasion)}.`;
  }
  if (score.dimensions.cohesion >= 0.95) {
    const vibe = sharedVibe(pieces);
    if (vibe !== null) return `Every piece speaks ${vibeLabel(vibe).toLowerCase()}.`;
  }
  return null;
}

function weatherLine(pieces: OutfitPieces, context: StyleContext): string | null {
  const weather = context.weather;
  if (weather === null) return null;
  const range = weatherRangeLabel(weather);
  const layer = pieces.outerwear;
  if (layer !== undefined && needsLayer(weather)) {
    if (weather.wet && !OutfitRubric.mentions(layer, ["rain", "waterproof"]))
      return `Check the forecast before relying on the ${garmentNoun(layer)} in rain.`;
    const rain = weather.wet ? " and the rain" : "";
    return `The ${garmentNoun(layer)} handles ${range}${rain}.`;
  }
  const midLayer = pieces.layer;
  const top = pieces.top;
  if (midLayer !== undefined && top !== undefined && layer === undefined && weather.lowC < 17) {
    return `Try the ${garmentNoun(midLayer)} over the ${garmentNoun(top)} for ${range}.`;
  }
  if (layer === undefined && !needsLayer(weather) && weather.highC >= 22) {
    return `Light enough for ${range}.`;
  }
  return null;
}

function sharedVibe(pieces: OutfitPieces): Vibe | null {
  const sets = orderedPieces(pieces)
    .map(({ item }) => new Set(item.vibes))
    .filter((set) => set.size > 0);
  const [first, ...rest] = sets;
  if (first === undefined || rest.length === 0) return null;
  const shared = rest.reduce(
    (common, set) => new Set([...common].filter((vibe) => set.has(vibe))),
    first,
  );
  return VIBES.find((vibe) => shared.has(vibe)) ?? null;
}

export function occasionPhrase(occasion: Occasion): string {
  switch (occasion) {
    case "everyday":
      return "every day";
    case "class":
      return "class";
    case "work":
      return "work";
    case "date":
      return "a date";
    case "interview":
      return "an interview";
    case "going_out":
      return "going out";
    case "gym":
      return "the gym";
    case "family_dinner":
      return "family dinner";
  }
}

/** "loafers", "coat": the subcategory if there is one, lowercased. */
export function garmentNoun(item: Item): string {
  return (item.subcategory ?? categoryLabel(item.category)).toLowerCase();
}

// MARK: Words

const SPELLED = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
];

const GROUPED = new Intl.NumberFormat("en-US");

/** "six", "eleven", then digits ("13", "1,234"). */
export function spelled(value: number): string {
  return SPELLED[value] ?? GROUPED.format(value);
}

/** "41 days", "six weeks", "three months". */
export function duration(days: number): string {
  if (days < 1) return "today";
  if (days === 1) return "a day";
  if (days < 14) return `${days} days`;
  if (days < 60) return `${spelled(roundHalfAwayFromZero(days / 7))} weeks`;
  if (days < 365) return `${spelled(roundHalfAwayFromZero(days / 30.4))} months`;
  return days < 730 ? "over a year" : `${spelled(Math.trunc(days / 365))} years`;
}

/** Garment nouns are plural more often than not: jeans, loafers, chelsea boots. */
export function isPlural(noun: string): boolean {
  const last = noun
    .split(" ")
    .filter((word) => word !== "")
    .at(-1)
    ?.toLowerCase();
  if (last === undefined) return false;
  return last.endsWith("s") && !last.endsWith("ss");
}
