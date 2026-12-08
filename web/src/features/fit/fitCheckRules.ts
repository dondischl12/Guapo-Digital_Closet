import {
  clip,
  FIT_CHECK_MAX_PIECES,
  FIT_PROFILE_MAX_NOTES,
  GARMENT_CATEGORIES,
  lookItemIds,
} from "../../core";
import type {
  FitNoteSuggestion,
  FitPoint,
  FitPointKind,
  FitProfile,
  GarmentCategory,
  Item,
  Look,
} from "../../core";
import { sameNote } from "./fitProfileForm";

// The mirror check's rules, kept pure so they're tested without a DOM.
// A port of the iOS FitCheckModel's helpers.

/** items.fit_notes holds at most this many characters. */
export const ITEM_FIT_NOTES_LIMIT = 1000;

/** "Runs long; crops short on me", kept under the column's 1000 characters. */
export function appendingFitNote(note: string, existing: string | null): string {
  const current = existing?.trim() ?? "";
  if (current === "") return note;
  if (current.toLocaleLowerCase().includes(note.toLocaleLowerCase())) return current;
  const separator = current.endsWith(".") || current.endsWith(";") ? " " : "; ";
  return clip(current + separator + note, ITEM_FIT_NOTES_LIMIT);
}

/**
 * Your profile with the note added. The same profile when it's already
 * there; null when the profile holds as many notes as it can.
 */
export function profileWithNote(profile: FitProfile, note: string): FitProfile | null {
  if (profile.notes.some((existing) => sameNote(existing, note))) return profile;
  if (profile.notes.length >= FIT_PROFILE_MAX_NOTES) return null;
  return { ...profile, notes: [...profile.notes, note] };
}

/** In the order you picked them; past the limit nothing more is added. */
export function togglePiece(selected: readonly string[], id: string): readonly string[] {
  if (selected.includes(id)) return selected.filter((existing) => existing !== id);
  return selected.length < FIT_CHECK_MAX_PIECES ? [...selected, id] : selected;
}

/**
 * What you're probably wearing: the look you logged today, else the one on
 * Today's stage. Pieces deleted since drop out.
 */
export function defaultPieceIds(
  worn: Look | null,
  current: Look | null,
  exists: (id: string) => boolean,
): string[] {
  const look = worn ?? current;
  return look ? lookItemIds(look).filter(exists).slice(0, FIT_CHECK_MAX_PIECES) : [];
}

/** The closet in category order for the picker, empty categories left out. */
export function piecesByCategory(
  items: readonly Item[],
): { readonly category: GarmentCategory; readonly items: readonly Item[] }[] {
  return GARMENT_CATEGORIES.flatMap((category) => {
    const inCategory = items.filter((item) => item.category === category);
    return inCategory.length > 0 ? [{ category, items: inCategory }] : [];
  });
}

/** Where a saved note goes, for its button: a piece's name, or your fit profile. */
export function noteTarget(
  note: FitNoteSuggestion,
  item: (id: string) => Item | undefined,
): string {
  if (note.itemId === null) return "your fit profile";
  return item(note.itemId)?.name ?? "this piece";
}

/** Keeps a pin fully on the photo even at the very edge. */
export function pinInset(value: number): number {
  return Math.min(0.95, Math.max(0.05, value));
}

/** What a pin on the photo says to a screen reader: "1, Shoulders sit clean". */
export function pinLabel(point: FitPoint): string {
  return `${point.number}, ${point.title}`;
}

/** Read before a point's title: color alone doesn't say which kind it is. */
export function pointKindLabel(kind: FitPointKind): string {
  return kind === "issue" ? "To fix" : "Works";
}

/** "1 numbered point", "3 numbered points" */
export function pointsSummary(count: number): string {
  return count === 1 ? "1 numbered point" : `${count} numbered points`;
}
