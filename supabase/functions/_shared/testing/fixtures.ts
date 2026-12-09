import type { ItemTags } from "../item-tags.ts";

/** A realistic, fully valid tagger answer, reused across tests. */
export const VALID_TAGS: ItemTags = {
  name: "Oatmeal crewneck",
  category: "top",
  subcategory: "crewneck",
  colors: ["oatmeal"],
  pattern: "textured",
  formality: 2,
  seasons: ["fall", "winter"],
  warmth: 4,
  fit: "relaxed",
  vibe: ["minimal", "classic"],
  fabric: "wool blend",
  brand: null,
  top_edge: "top",
};

/**
 * A small closet as the app sends it to style and fit-check. Idle 30+ days:
 * c1, c3, c8. No two pieces share a name, so tests can tell them apart.
 */
export const CANDIDATES = [
  {
    ref: "c1",
    slot: "top",
    name: "Oatmeal crewneck",
    subcategory: "crewneck",
    colors: ["oatmeal"],
    pattern: "solid",
    formality: 2,
    warmth: 3,
    fit: "relaxed",
    vibe: ["minimal", "classic"],
    fabric: "Wool blend",
    fit_notes: "Crops short on me",
    idle_days: 90,
  },
  candidate("c2", "top", "White oxford shirt", ["white"], 3),
  candidate("c3", "outerwear", "Camel trench", ["camel"], 45),
  candidate("c4", "bottom", "Grey wide-leg trousers", ["grey"], 5),
  candidate("c5", "bottom", "Dark indigo jeans", ["indigo"], 1),
  candidate("c6", "shoes", "Brown suede loafers", ["brown"], 10),
  candidate("c7", "shoes", "White leather sneakers", ["white"], 2),
  candidate("c8", "full_body", "Navy knit dress", ["navy"], 60),
  candidate("c9", "accessory", "Black leather belt", ["black"], 20),
] as const;

function candidate(ref: string, slot: string, name: string, colors: string[], idleDays: number) {
  return {
    ref,
    slot,
    name,
    subcategory: null,
    colors,
    pattern: "solid",
    formality: 3,
    warmth: 2,
    fit: "regular",
    vibe: ["classic"],
    fabric: null,
    fit_notes: null,
    idle_days: idleDays,
  };
}
