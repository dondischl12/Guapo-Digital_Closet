import type { GarmentCategory } from "../taxonomy/taxonomy";

// How big a piece is in real life, so a look can lay pieces out in proportion:
// jeans longer than a sweater, loafers a third of a coat.
//
// The size is in centimetres: the length (collar or waistband to hem) for
// clothes, the longest side for shoes and accessories. It comes from the
// subcategory's words, first match wins, so "sweatshirt" is checked before
// "shirt"; anything unknown gets its category's usual size. A port of
// GuapoCore's `GarmentScale`.

/** What the size measures on the cutout. */
export type GarmentScaleAxis = "height" | "longestSide";

export function garmentScaleAxis(category: GarmentCategory): GarmentScaleAxis {
  switch (category) {
    case "top":
    case "bottom":
    case "outerwear":
    case "full_body":
      return "height";
    case "shoes":
    case "accessory":
      return "longestSide";
  }
}

/** Real-life size in centimetres. */
export function garmentScaleSize(category: GarmentCategory, subcategory: string | null): number {
  const words = subcategory?.toLowerCase() ?? "";
  const match = SIZES[category].find(([word]) => word !== "" && words.includes(word));
  return match?.[1] ?? USUAL[category];
}

/** Whether an accessory's subcategory names a bag. */
export function garmentScaleIsBag(subcategory: string | null): boolean {
  const words = subcategory?.toLowerCase() ?? "";
  return ["bag", "tote", "backpack", "purse", "clutch"].some((word) => words.includes(word));
}

const USUAL: Readonly<Record<GarmentCategory, number>> = {
  top: 70,
  bottom: 102,
  outerwear: 76,
  full_body: 120,
  shoes: 30,
  accessory: 28,
};

// Ordered lists: the first word found in the subcategory wins.
const SIZES: Readonly<Record<GarmentCategory, readonly (readonly [string, number])[]>> = {
  top: [
    ["t-shirt", 70],
    ["tee", 70],
    ["tank", 66],
    ["sweatshirt", 68],
    ["overshirt", 76],
    ["hoodie", 70],
    ["quarter", 68],
    ["half-zip", 68],
    ["cardigan", 66],
    ["sweater", 66],
    ["crewneck", 66],
    ["turtleneck", 66],
    ["polo", 70],
    ["henley", 70],
    ["blouse", 64],
    ["oxford", 78],
    ["shirt", 77],
  ],
  bottom: [
    ["shorts", 50],
    ["mini", 42],
    ["midi", 78],
    ["maxi", 100],
    ["skirt", 62],
    ["legging", 92],
    ["jogger", 98],
    ["sweatpant", 98],
    ["jeans", 104],
    ["chino", 102],
    ["cargo", 102],
    ["trouser", 104],
  ],
  outerwear: [
    ["trench", 110],
    ["overcoat", 105],
    ["parka", 88],
    ["puffer", 72],
    ["bomber", 64],
    ["denim", 62],
    ["leather", 62],
    ["chore", 72],
    ["blazer", 76],
    ["fleece", 68],
    ["rain", 78],
    ["vest", 62],
    ["coat", 95],
    ["jacket", 70],
  ],
  full_body: [
    ["mini", 85],
    ["maxi", 140],
    ["midi", 120],
    ["dress", 110],
    ["jumpsuit", 145],
    ["overall", 140],
    ["suit", 150],
  ],
  shoes: [
    ["sandal", 27],
    ["slide", 27],
    ["boot", 31],
  ],
  accessory: [
    ["beanie", 24],
    ["cap", 26],
    ["hat", 34],
    ["scarf", 75],
    ["belt", 55],
    ["backpack", 45],
    ["tote", 45],
    ["bag", 38],
    ["sunglasses", 15],
    ["watch", 22],
    ["ring", 6],
    ["bracelet", 9],
    ["necklace", 16],
    ["jewel", 14],
    ["glove", 26],
  ],
};
