import { z } from "zod";
import { OUTFIT_SLOTS } from "../flat-lay/outfit-slot";
import type { OutfitSlot } from "../flat-lay/outfit-slot";
import { decodeWith, isOneOf, uuidSchema } from "../support/wire";
import type { Uuid } from "../support/wire";

/** Item ids by slot, with no rules applied (what a model answer or a raw row holds). */
export type SlotPieces = Readonly<Partial<Record<OutfitSlot, Uuid>>>;

/**
 * An outfit as one item per slot. A full-body piece (dress, jumpsuit, suit)
 * replaces top + bottom, and an item sits in one slot only.
 *
 * Build looks with `makeLook` and `lookSetting`, which keep those rules; the
 * keys are always in slot order, so two equal looks also serialize the same.
 */
export type Look = SlotPieces;

export const EMPTY_LOOK: Look = {};

/** A look from any pieces, applying the rules slot by slot in slot order. */
export function makeLook(pieces: Readonly<Partial<Record<OutfitSlot, Uuid | null>>> = {}): Look {
  let look: Look = EMPTY_LOOK;
  for (const slot of OUTFIT_SLOTS) {
    const id = pieces[slot];
    if (id !== undefined && id !== null) look = lookSetting(look, id, slot);
  }
  return look;
}

/** Puts `id` in `slot` (null clears it), keeping full-body and top/bottom exclusive. */
export function lookSetting(look: Look, id: Uuid | null, slot: OutfitSlot): Look {
  const next: Partial<Record<OutfitSlot, Uuid>> = { ...look };
  if (id === null) {
    next[slot] = undefined;
    return ordered(next);
  }
  const normalized = id.toLowerCase();
  switch (slot) {
    case "full_body":
      next.top = undefined;
      next.bottom = undefined;
      break;
    case "top":
    case "bottom":
      next.full_body = undefined;
      break;
    case "outerwear":
    case "layer":
    case "shoes":
    case "accessory":
      break;
  }
  // An item can only be in one slot.
  for (const other of OUTFIT_SLOTS) {
    if (other !== slot && next[other] === normalized) next[other] = undefined;
  }
  next[slot] = normalized;
  return ordered(next);
}

/** Item ids in slot order (outerwear, layer, top, bottom, full body, shoes, accessory). */
export function lookItemIds(look: SlotPieces): Uuid[] {
  return OUTFIT_SLOTS.flatMap((slot) => {
    const id = look[slot];
    return id === undefined ? [] : [id];
  });
}

export function lookFilledSlots(look: SlotPieces): OutfitSlot[] {
  return OUTFIT_SLOTS.filter((slot) => look[slot] !== undefined);
}

export function isLookEmpty(look: SlotPieces): boolean {
  return lookFilledSlots(look).length === 0;
}

/** Drops pieces that are no longer in the closet or not available. */
export function lookPruned(look: Look, keeping: ReadonlySet<Uuid>): Look {
  const kept: Partial<Record<OutfitSlot, Uuid>> = {};
  for (const slot of lookFilledSlots(look)) {
    const id = look[slot];
    if (id !== undefined && keeping.has(id)) kept[slot] = id;
  }
  return makeLook(kept);
}

/** A string that is equal for equal looks: the key for sets and maps of looks. */
export function lookKey(look: SlotPieces): string {
  return OUTFIT_SLOTS.map((slot) => look[slot] ?? "").join("|");
}

export function looksEqual(a: SlotPieces, b: SlotPieces): boolean {
  return lookKey(a) === lookKey(b);
}

function ordered(pieces: Partial<Record<OutfitSlot, Uuid>>): Look {
  const look: Partial<Record<OutfitSlot, Uuid>> = {};
  for (const slot of OUTFIT_SLOTS) {
    const id = pieces[slot];
    if (id !== undefined) look[slot] = id;
  }
  return look;
}

// MARK: Wire

/**
 * Stored as `{ "top": "<uuid>", … }`, keyed by slot id, so a saved look reads
 * the same in local storage and in logs.
 */
export function encodeLook(look: Look): Readonly<Partial<Record<OutfitSlot, Uuid>>> {
  return ordered(look);
}

/** Reads a saved look; unknown slot keys are skipped and the look rules re-applied. */
export function decodeLook(json: unknown): Look {
  const raw = decodeWith(z.record(z.string(), uuidSchema), json, "a look");
  const pieces: Partial<Record<OutfitSlot, Uuid>> = {};
  for (const [key, id] of Object.entries(raw)) {
    if (isOneOf(OUTFIT_SLOTS, key)) pieces[key] = id;
  }
  return makeLook(pieces);
}
