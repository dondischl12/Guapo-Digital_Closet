import type { GarmentCategory } from "../taxonomy/taxonomy";

/**
 * Where a garment sits in an outfit, and on the flat lay. The order is the
 * slot order everything lists pieces in: outermost first. `layer` is a top
 * worn over the base top: a sweater, quarter-zip, cardigan, hoodie or
 * overshirt (see `layering.ts`).
 */
export const OUTFIT_SLOTS = [
  "outerwear",
  "layer",
  "top",
  "bottom",
  "full_body",
  "shoes",
  "accessory",
] as const;
export type OutfitSlot = (typeof OUTFIT_SLOTS)[number];

/** The category that fills a slot (a layer is a top; `full_body` stays `full_body`). */
export function slotCategory(slot: OutfitSlot): GarmentCategory {
  switch (slot) {
    case "outerwear":
      return "outerwear";
    case "layer":
    case "top":
      return "top";
    case "bottom":
      return "bottom";
    case "full_body":
      return "full_body";
    case "shoes":
      return "shoes";
    case "accessory":
      return "accessory";
  }
}

/** Lowercase noun for copy like "Swap the shoes". */
export function slotNoun(slot: OutfitSlot): string {
  switch (slot) {
    case "outerwear":
      return "outerwear";
    case "layer":
      return "layer";
    case "top":
      return "top";
    case "bottom":
      return "bottoms";
    case "full_body":
      return "look";
    case "shoes":
      return "shoes";
    case "accessory":
      return "accessory";
  }
}

/** Position in `OUTFIT_SLOTS`, for sorting. */
export function slotOrder(slot: OutfitSlot): number {
  return OUTFIT_SLOTS.indexOf(slot);
}
