import { FIT_PROFILE_HEIGHT_RANGE, FIT_PROFILE_MAX_NOTES, rangeContains } from "../../core";
import type { FitProfile } from "../../core";

// The Fit screen's form rules, kept pure so they're tested without a DOM.
// A port of the iOS FitProfileView's helpers.

/** The parts of a fit profile the screen edits. */
export interface FitProfileDraft {
  readonly heightCm: number | null;
  readonly notes: readonly string[];
}

/** Notes people reach for most, offered as one-tap chips. */
export const FIT_NOTE_SUGGESTIONS: readonly string[] = [
  "Long torso",
  "Short torso",
  "Long legs",
  "Short legs",
  "Broad shoulders",
  "Narrow shoulders",
  "Athletic thighs",
  "Slim build",
  "Prefer relaxed tops",
  "Prefer high-rise bottoms",
  "Sleeves often run short",
  "Avoid skinny fits",
  "Size down in knits",
];

/** Where "Add your height" starts. */
export const DEFAULT_HEIGHT_CM = 175;

/** The stylist reads each note up to this length (profileWire clips there). */
export const FIT_NOTE_MAX_LENGTH = 120;

export function draftOf(profile: FitProfile): FitProfileDraft {
  return { heightCm: profile.heightCm, notes: profile.notes };
}

export function draftDiffers(draft: FitProfileDraft, profile: FitProfile): boolean {
  return (
    draft.heightCm !== profile.heightCm ||
    draft.notes.length !== profile.notes.length ||
    draft.notes.some((note, index) => note !== profile.notes[index])
  );
}

// MARK: Height

/** 180 → "5′11″" */
export function imperialHeight(centimeters: number): string {
  const { feet, inches } = feetAndInches(centimeters);
  return `${feet}′${inches}″`;
}

/** 180 → "5 feet 11 inches", for screen readers (which read ′ and ″ as symbols). */
export function spokenImperialHeight(centimeters: number): string {
  const { feet, inches } = feetAndInches(centimeters);
  return `${feet} ${feet === 1 ? "foot" : "feet"} ${inches} ${inches === 1 ? "inch" : "inches"}`;
}

function feetAndInches(centimeters: number): { feet: number; inches: number } {
  const totalInches = Math.round(centimeters / 2.54);
  return { feet: Math.floor(totalInches / 12), inches: totalInches % 12 };
}

/** Rounded and held inside the profile's range (100–250 cm). */
export function clampHeight(centimeters: number): number {
  const { min, max } = FIT_PROFILE_HEIGHT_RANGE;
  return Math.min(max, Math.max(min, Math.round(centimeters)));
}

/**
 * The height being typed, once it's a whole, in-range number of
 * centimetres; else null. The field commits each such value as you type,
 * so a half-typed "18" never replaces 183.
 */
export function typedHeight(text: string): number | null {
  const digits = text.trim();
  if (!/^\d{1,3}$/.test(digits)) return null;
  const value = Number(digits);
  return rangeContains(FIT_PROFILE_HEIGHT_RANGE, value) ? value : null;
}

// MARK: Notes

/** Notes are the same if they differ only in case or surrounding spaces. */
export function sameNote(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The notes with one more at the end, unless it's blank, already there, or the list is full. */
export function withNote(notes: readonly string[], text: string): readonly string[] {
  const note = text.trim();
  if (note === "" || notes.length >= FIT_PROFILE_MAX_NOTES) return notes;
  if (notes.some((existing) => sameNote(existing, note))) return notes;
  return [...notes, note];
}

export function withoutNote(notes: readonly string[], index: number): readonly string[] {
  return notes.filter((_, i) => i !== index);
}

/** Suggestions you haven't added yet; none once the profile is full. */
export function remainingSuggestions(notes: readonly string[]): readonly string[] {
  if (notes.length >= FIT_PROFILE_MAX_NOTES) return [];
  return FIT_NOTE_SUGGESTIONS.filter(
    (suggestion) => !notes.some((note) => sameNote(note, suggestion)),
  );
}
