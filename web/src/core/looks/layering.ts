import type { OutfitSlot } from "../flat-lay/outfit-slot";
import type { Item } from "../models/item";
import type { Uuid } from "../support/wire";
import { categorySlot } from "../taxonomy/taxonomy";

// Which tops are worn over another top.
//
// A sweater, quarter-zip, cardigan, hoodie, sweatshirt or overshirt is a mid
// layer: a look wears it over a base top (a tee, shirt, polo…) in the
// `layer` slot, the way people actually dress. A closet with no base top to
// wear underneath lets its mid layers stand in as the top, so it can still
// make a look. A port of GuapoCore's `Layering`.

/** Subcategory words for tops worn over a base top. */
const MID_LAYER_WORDS: readonly string[] = [
  "sweater",
  "crewneck",
  "crew neck",
  "quarter-zip",
  "quarter zip",
  "half-zip",
  "half zip",
  "1/4 zip",
  "cardigan",
  "hoodie",
  "sweatshirt",
  "overshirt",
  "shacket",
  "jumper",
  "pullover",
  "zip-up",
  "zip up",
];

/** Words that keep a top a base top whatever else it says ("crewneck tee"). */
const BASE_TOP_WORDS: readonly string[] = ["tee", "t-shirt", "tank"];

export function isMidLayer(item: Item): boolean {
  if (item.category !== "top" || item.subcategory === null) return false;
  const subcategory = item.subcategory.toLowerCase();
  if (BASE_TOP_WORDS.some((word) => subcategory.includes(word))) return false;
  return MID_LAYER_WORDS.some((word) => subcategory.includes(word));
}

/** Whether any of these pieces is a top that can go under a mid layer. */
export function hasBaseTop(items: Iterable<Item>): boolean {
  for (const item of items) if (item.category === "top" && !isMidLayer(item)) return true;
  return false;
}

/**
 * The slot a piece takes: a mid layer goes over the top when there is a
 * base top to wear under it, and stands in as the top when there isn't.
 */
export function layeringSlot(item: Item, baseTop: boolean): OutfitSlot {
  return isMidLayer(item) && baseTop ? "layer" : categorySlot(item.category);
}

/** Each piece's slot when looks are built from `items` (the first of a repeated id wins). */
export function layeringSlots(items: readonly Item[]): Map<Uuid, OutfitSlot> {
  const baseTop = hasBaseTop(items);
  const slots = new Map<Uuid, OutfitSlot>();
  for (const item of items) {
    if (!slots.has(item.id)) slots.set(item.id, layeringSlot(item, baseTop));
  }
  return slots;
}
