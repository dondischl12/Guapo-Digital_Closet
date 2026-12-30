import type { OutfitSlot } from "../flat-lay/outfit-slot";
import type { Item } from "../models/item";
import type { Uuid } from "../support/wire";
import { categorySlot } from "../taxonomy/taxonomy";

import type { GarmentCategory } from "../taxonomy/taxonomy";
export const upperKinds = {
  base: {
    title: "Underlayers",
    slot: "top",
    types: ["long-sleeve undershirt", "thermal base layer", "undershirt"],
    warmth: 2,
  },
  tee: {
    title: "Tees & polos",
    slot: "top",
    types: ["t-shirt", "long-sleeve tee", "polo", "jersey", "tank", "henley"],
    warmth: 2,
  },
  shirt: {
    title: "Shirts",
    slot: "top",
    types: ["shirt", "oxford shirt", "linen shirt", "blouse", "button-down"],
    warmth: 2,
  },
  knit: {
    title: "Knits",
    slot: "layer",
    types: ["sweater", "knit", "crewneck", "quarter-zip", "turtleneck", "cardigan"],
    warmth: 3,
  },
  hood: {
    title: "Hoodies & sweats",
    slot: "layer",
    types: ["hoodie", "zip-up hoodie", "sweatshirt", "fleece pullover"],
    warmth: 3,
  },
  over: { title: "Overshirts", slot: "layer", types: ["overshirt", "shacket"], warmth: 3 },
  jacket: {
    title: "Jackets",
    slot: "outerwear",
    types: [
      "jacket",
      "suede jacket",
      "leather jacket",
      "denim jacket",
      "bomber",
      "blazer",
      "vest",
      "windbreaker",
      "rain shell",
    ],
    warmth: 3,
  },
  coat: {
    title: "Coats",
    slot: "outerwear",
    types: ["coat", "overcoat", "trench coat", "parka", "puffer"],
    warmth: 4,
  },
} as const;
export type UpperKind = keyof typeof upperKinds;
export const kindKeys = Object.keys(upperKinds) as UpperKind[];
export function upperKind(
  category: GarmentCategory,
  type: string | null,
  name: string,
): UpperKind | undefined {
  if (category !== "top" && category !== "outerwear") return undefined;
  const kind = type?.trim().toLowerCase() ?? "";
  const label = ["", "top", "outerwear", "layer"].includes(kind) ? name.toLowerCase() : kind;
  const exact = kindKeys.find((k) => upperKinds[k].types.some((t) => t === label));
  if (exact) return exact;
  const has = (...words: string[]) => words.some((w) => label.includes(w));
  if (has("undershirt", "base layer", "baselayer", "thermal underwear")) return "base";
  if (has("overshirt", "over-shirt", "shacket", "shirt jacket")) return "over";
  if (has("coat", "parka", "puffer")) return "coat";
  if (has("jacket", "bomber", "blazer", "shell", "windbreaker", "vest", "anorak")) return "jacket";
  if (has("tee", "t-shirt", "t shirt", "tank", "jersey", "polo", "henley")) return "tee";
  if (has("hoodie", "hooded sweatshirt", "sweatshirt", "hoody", "fleece pullover")) return "hood";
  if (
    has(
      "sweater",
      "crewneck",
      "crew neck",
      "quarter-zip",
      "quarter zip",
      "half-zip",
      "half zip",
      "1/4 zip",
      "cardigan",
      "jumper",
      "pullover",
      "zip-up",
      "zip up",
      "knit",
      "turtleneck",
    )
  )
    return "knit";
  if (has("shirt", "button-down", "button down", "oxford", "blouse")) return "shirt";

  return category === "outerwear" ? "jacket" : "tee";
}
export function itemKind(item: Item): UpperKind | undefined {
  return upperKind(item.category, item.subcategory, item.name);
}
export function garmentRole(item: Item): OutfitSlot {
  const kind = itemKind(item);
  if (kind === "knit" && item.subcategory?.toLowerCase() === "turtleneck") return "top";
  return kind ? upperKinds[kind].slot : categorySlot(item.category);
}
export function compatible(top: Item | undefined, layer: Item | undefined): boolean {
  if (!top) return true;
  if (itemKind(top) === "base") return !!layer;
  if (layer) return !isMidLayer(top) && itemKind(layer) !== "shirt";
  return true;
}
export function isMidLayer(item: Item): boolean {
  return garmentRole(item) === "layer";
}
export function hasBaseTop(items: Iterable<Item>): boolean {
  for (const item of items) if (garmentRole(item) === "top") return true;
  return false;
}
export function layeringSlot(item: Item, baseTop: boolean): OutfitSlot {
  return isMidLayer(item) && !baseTop ? "top" : garmentRole(item);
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
