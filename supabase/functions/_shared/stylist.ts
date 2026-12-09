/**
 * Wire shapes the two stylist functions (style, fit-check) share, from
 * docs/STYLIST_API.md: candidates with short refs, the fit profile, slots and
 * occasions, plus small helpers for reading what the model wrote.
 *
 * A nullable field may also be left out, and then reads as null: Swift's
 * synthesized Encodable skips nil optionals, and a missing key means the same.
 */
import { z } from "zod";
import {
  CATEGORY_IDS,
  COLOR_IDS,
  FIT_IDS,
  OCCASION_IDS,
  PATTERN_IDS,
  VIBE_IDS,
} from "./taxonomy.ts";

/**
 * A candidate's slot is its category (full_body stays full_body), except a mid
 * layer: a sweater, quarter-zip, cardigan, hoodie or overshirt the app sends
 * as "layer", to wear over a top. Older apps never send "layer".
 */
export const SlotSchema = z.enum([...CATEGORY_IDS, "layer"]);
export type Slot = z.infer<typeof SlotSchema>;

/** The order pieces are listed in, outermost first, as the app's Look lists them. */
export const SLOT_ORDER: readonly Slot[] = [
  "outerwear",
  "layer",
  "top",
  "bottom",
  "full_body",
  "shoes",
  "accessory",
];

export const OccasionSchema = z.enum(OCCASION_IDS);

export const RefSchema = z.string().regex(/^c[0-9]{1,3}$/, 'refs look like "c1" … "c999"');

const formalityOrWarmth = z.number().int().min(1).max(5);

export const CandidateSchema = z
  .object({
    ref: RefSchema,
    slot: SlotSchema,
    name: z.string().min(1).max(60),
    subcategory: z.string().max(40).nullable().default(null),
    colors: z.array(z.enum(COLOR_IDS)).min(1).max(3),
    pattern: z.enum(PATTERN_IDS).nullable().default(null),
    formality: formalityOrWarmth.nullable().default(null),
    warmth: formalityOrWarmth.nullable().default(null),
    fit: z.enum(FIT_IDS).nullable().default(null),
    vibe: z.array(z.enum(VIBE_IDS)).max(3),
    fabric: z.string().max(40).nullable().default(null),
    fit_notes: z.string().max(300).nullable().default(null),
    idle_days: z.number().int().min(0),
  })
  .strict();

export type Candidate = z.infer<typeof CandidateSchema>;

export const ProfileSchema = z
  .object({
    // The fit_profile CHECK's range, so nothing the app can store is refused here.
    height_cm: z.number().int().min(100).max(250).nullable().default(null),
    notes: z.array(z.string().max(120)).max(40),
  })
  .strict();

export type Profile = z.infer<typeof ProfileSchema>;

/** Adds an issue for every ref that appears more than once in `refs`, at `path`. */
export function checkUniqueRefs(
  refs: readonly string[],
  path: (index: number) => (string | number)[],
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  refs.forEach((ref, index) => {
    if (seen.has(ref)) {
      ctx.addIssue({ code: "custom", message: `duplicate ref "${ref}"`, path: path(index) });
    }
    seen.add(ref);
  });
}

/**
 * Model text as the app will show it: no emoji (the copy is plain), no
 * runs of whitespace, no leading or trailing space.
 */
export function tidy(text: string): string {
  return text
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A tidied string of 1…max characters, or null if it isn't one. */
export function tidyWithin(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = tidy(value);
  return text.length >= 1 && text.length <= max ? text : null;
}

/** JSON Schema for "this, or null", in the anyOf form Gemini's structured output documents. */
export function orNull(schema: Record<string, unknown>): Record<string, unknown> {
  return { anyOf: [schema, { type: "null" }] };
}
