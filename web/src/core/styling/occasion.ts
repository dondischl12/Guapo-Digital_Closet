import taxonomy from "@shared/taxonomy.json";
import { escapeRegExp } from "../support/text";
import type { IntRange, Vibe } from "../taxonomy/taxonomy";
import { taxonomyTable } from "../taxonomy/taxonomy";

/**
 * What you're dressing for. The ids are the `occasions` list in
 * taxonomy.json (the Edge Functions and the database CHECKs use the same ids).
 */
export const OCCASIONS = [
  "everyday",
  "class",
  "work",
  "date",
  "interview",
  "going_out",
  "gym",
  "family_dinner",
] as const;
export type Occasion = (typeof OCCASIONS)[number];

const occasions = taxonomyTable(OCCASIONS, taxonomy.occasions, "occasion");

export function occasionLabel(occasion: Occasion): string {
  return occasions[occasion].label;
}

/**
 * Formality a top, bottom or full-body piece may have for this occasion.
 * Shoes, layers and accessories get one step of slack (see `CandidatePool`).
 */
export function occasionFormality(occasion: Occasion): IntRange {
  switch (occasion) {
    case "everyday":
    case "class":
      return { min: 1, max: 3 };
    case "work":
      return { min: 2, max: 4 };
    case "date":
    case "going_out":
    case "family_dinner":
      return { min: 2, max: 4 };
    case "interview":
      return { min: 3, max: 5 };
    case "gym":
      return { min: 1, max: 2 };
  }
}

/** Occasions where being comfortable matters more than looking sharp. */
export function occasionImpliesComfort(occasion: Occasion): boolean {
  return occasion === "gym";
}

/** Vibes that suit the occasion, used as a soft nudge in the rubric. */
export function occasionFavoredVibes(occasion: Occasion): ReadonlySet<Vibe> {
  switch (occasion) {
    case "everyday":
    case "class":
      return new Set();
    case "work":
      return new Set(["smart_casual", "classic", "tailored", "minimal"]);
    case "date":
      return new Set(["classic", "minimal", "old_money", "smart_casual"]);
    case "interview":
      return new Set(["tailored", "classic", "minimal", "smart_casual"]);
    case "going_out":
      return new Set(["streetwear", "edgy", "minimal", "classic"]);
    case "gym":
      return new Set(["athleisure"]);
    case "family_dinner":
      return new Set(["classic", "smart_casual", "prep", "old_money"]);
  }
}

// MARK: Dress codes

/** Most specific phrases first: "business casual" must win over "casual". */
const DRESS_CODES: readonly { readonly phrases: readonly string[]; readonly bounds: IntRange }[] = [
  { phrases: ["black tie", "white tie", "black-tie", "gala"], bounds: { min: 5, max: 5 } },
  { phrases: ["cocktail", "semi-formal", "semiformal", "semi formal"], bounds: { min: 4, max: 5 } },
  { phrases: ["business formal", "formal"], bounds: { min: 4, max: 5 } },
  { phrases: ["business casual"], bounds: { min: 3, max: 4 } },
  { phrases: ["smart casual", "smart-casual", "dressy casual"], bounds: { min: 2, max: 4 } },
  { phrases: ["dressy", "dressed up"], bounds: { min: 3, max: 5 } },
  { phrases: ["athletic", "athleisure", "workout", "sporty"], bounds: { min: 1, max: 2 } },
  { phrases: ["casual", "relaxed", "laid back", "laid-back"], bounds: { min: 1, max: 3 } },
];

/**
 * Turns a dress code written in plain words into formality bounds. Anything
 * it doesn't recognize goes to the stylist model as-is (`read_as` reports
 * how the model understood it).
 */
export function dressCodeFormality(text: string | null | undefined): IntRange | null {
  if (text === null || text === undefined) return null;
  const lowered = text.toLowerCase();
  for (const entry of DRESS_CODES) {
    if (entry.phrases.some((phrase) => mentionsPhrase(phrase, lowered))) return entry.bounds;
  }
  return null;
}

// MARK: Finding a phrase in what you typed

const NEGATIONS: ReadonlySet<string> = new Set([
  "not",
  "no",
  "avoid",
  "nothing",
  "never",
  "without",
  "isn't",
  "isnt",
  "non",
]);

/**
 * ICU's `\w`, which Swift's regex `\b` is built on: letters, marks, decimal
 * digits, connector punctuation and the zero-width joiners. JavaScript's own
 * `\b` only knows ASCII, so the boundary is spelled out with lookarounds.
 */
const WORD = String.raw`[\p{Alphabetic}\p{M}\p{Nd}\p{Pc}‌‍]`;
const BOUNDARY = `(?:(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`;

/**
 * Whole words only ("informal" isn't "formal", "prepared" isn't "prep"),
 * and not right after a negation ("nothing too dressy", "non-formal").
 * `text` should already be lowercased.
 */
export function mentionsPhrase(phrase: string, text: string): boolean {
  const pattern = new RegExp(`${BOUNDARY}${escapeRegExp(phrase.toLowerCase())}${BOUNDARY}`, "gu");
  for (const match of text.matchAll(pattern)) {
    // The two words before it; a word is letters and apostrophes, as Swift splits on anything else.
    const before = text
      .slice(0, match.index)
      .split(/[^\p{Alphabetic}\p{M}']+/u)
      .filter((word) => word !== "")
      .slice(-2);
    if (!before.some((word) => NEGATIONS.has(word))) return true;
  }
  return false;
}
