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
};
