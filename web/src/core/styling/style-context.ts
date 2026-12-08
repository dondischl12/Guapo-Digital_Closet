import type { Item } from "../models/item";
import type { FitProfile } from "../models/records";
import { clip, trimmed } from "../support/text";
import type { Uuid } from "../support/wire";
import { VIBES, vibeLabel } from "../taxonomy/taxonomy";
import type { IntRange, Vibe } from "../taxonomy/taxonomy";
import type { Occasion } from "./occasion";
import {
  dressCodeFormality,
  mentionsPhrase,
  occasionFavoredVibes,
  occasionFormality,
  occasionImpliesComfort,
} from "./occasion";
import type { WeatherBrief } from "./weather";

/** Everything you told the stylist about today, plus the weather. */
export interface StyleContext {
  readonly occasion: Occasion;
  /** Your own words: a dress code ("cocktail") or a vibe ("old money but not try-hard"). */
  readonly request: string | null;
  /** "Long day on my feet": avoid stiff fabrics and dress shoes. */
  readonly comfort: boolean;
  /** Every look must include a piece idle for 30+ days, when there is one. */
  readonly rediscover: boolean;
  /** "Build around this": every look must include it. */
  readonly pinned: Uuid | null;
  readonly weather: WeatherBrief | null;
}

export const MAX_REQUEST_LENGTH = 200;

/** A context with Swift's defaults (everyday, nothing else); the request is cleaned. */
export function makeStyleContext(init: Partial<StyleContext> = {}): StyleContext {
  return {
    occasion: init.occasion ?? "everyday",
    request: cleanRequest(init.request),
    comfort: init.comfort ?? false,
    rediscover: init.rediscover ?? false,
    pinned: init.pinned?.toLowerCase() ?? null,
    weather: init.weather ?? null,
  };
}

/** Trimmed and capped; empty means none. */
export function cleanRequest(request: string | null | undefined): string | null {
  if (request === null || request === undefined) return null;
  const text = trimmed(request);
  return text === "" ? null : clip(text, MAX_REQUEST_LENGTH);
}

/** A recognized dress code wins over the occasion's default range. */
export function contextFormality(context: StyleContext): IntRange {
  return dressCodeFormality(context.request) ?? occasionFormality(context.occasion);
}

export function wantsComfort(context: StyleContext): boolean {
  return context.comfort || occasionImpliesComfort(context.occasion);
}

/** Vibes the occasion favors, plus any taxonomy vibe named in your request. */
export function favoredVibes(context: StyleContext): ReadonlySet<Vibe> {
  const vibes = new Set(occasionFavoredVibes(context.occasion));
  if (context.request !== null) {
    const lowered = context.request.toLowerCase();
    for (const vibe of VIBES) {
      if (mentionsPhrase(vibeLabel(vibe), lowered)) vibes.add(vibe);
    }
  }
  return vibes;
}

// MARK: Fit preferences

/**
 * Fit notes the rubric can act on. Free-text notes still reach the stylist
 * model verbatim; these are the ones simple enough to score on the device.
 */
export interface FitPreferences {
  readonly longTorso: boolean;
  readonly shortTorso: boolean;
  readonly prefersRelaxedTops: boolean;
  readonly avoidsSkinnyFits: boolean;
  readonly slimBuild: boolean;
}

export const NO_FIT_PREFERENCES: FitPreferences = {
  longTorso: false,
  shortTorso: false,
  prefersRelaxedTops: false,
  avoidsSkinnyFits: false,
  slimBuild: false,
};

export function fitPreferences(profile: FitProfile): FitPreferences {
  const notes = profile.notes.map((note) => note.toLowerCase());
  const any = (...phrases: string[]) =>
    notes.some((note) => phrases.some((phrase) => note.includes(phrase)));
  return {
    longTorso: any("long torso"),
    shortTorso: any("short torso"),
    prefersRelaxedTops: any("relaxed top", "prefer relaxed", "loose top"),
    avoidsSkinnyFits: any("avoid skinny", "no skinny", "hate skinny", "avoid slim"),
    slimBuild: any("slim build", "skinny build", "thin build"),
  };
}

export interface PieceFit {
  /** 0…1: how well the piece suits your notes. */
  readonly factor: number;
  /** The note that cost it, if one did. */
  readonly reason: string | null;
}

/** 0…1 for how well one piece suits these notes, with the note that cost it. */
export function fitOf(preferences: FitPreferences, item: Item): PieceFit {
  let factor = 1.0;
  let reason: string | null = null;
  const notes = item.fitNotes?.toLowerCase() ?? "";
  const isTop = item.category === "top";
  if (isTop && preferences.longTorso && (item.fit === "cropped" || runsShort(notes))) {
    factor *= 0.45;
    reason = "Runs short with a long torso";
  }
  if (isTop && preferences.shortTorso && item.fit === "oversized") {
    factor *= 0.8;
  }
  if (isTop && preferences.prefersRelaxedTops && item.fit === "slim") {
    factor *= 0.6;
    reason ??= "You prefer relaxed tops";
  }
  if (
    isTop &&
    preferences.prefersRelaxedTops &&
    (item.fit === "relaxed" || item.fit === "oversized")
  ) {
    factor = Math.min(1, factor * 1.1);
  }
  if (item.category === "bottom" && preferences.avoidsSkinnyFits && item.fit === "slim") {
    factor *= 0.5;
    reason ??= "You avoid skinny fits";
  }
  if (preferences.slimBuild && item.fit === "oversized" && item.category !== "outerwear") {
    factor *= 0.85;
  }
  return { factor: Math.min(1, factor), reason };
}

// MARK: Fit rules

/** Notes that mean "don't put this in a look", whatever the occasion. */
const RULED_OUT_PHRASES = [
  "doesn't fit",
  "doesnt fit",
  "does not fit",
  "too small",
  "too tight",
  "too big",
  "needs tailoring",
  "need to tailor",
  "don't wear",
  "dont wear",
  "do not wear",
  "broken",
  "ripped",
];

/** What your own fit notes on a piece say about wearing it: true when they rule it out. */
export function isRuledOut(item: Item): boolean {
  const notes = item.fitNotes?.toLowerCase() ?? "";
  if (notes === "") return false;
  return RULED_OUT_PHRASES.some((phrase) => notes.includes(phrase));
}

/** Notes that say a top rides up or crops short on you. */
export function runsShort(notes: string): boolean {
  return [
    "crops short",
    "cropped on me",
    "runs short",
    "short on me",
    "rides up",
    "too short",
  ].some((phrase) => notes.includes(phrase));
}
