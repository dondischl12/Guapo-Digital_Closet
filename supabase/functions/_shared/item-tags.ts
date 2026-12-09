/**
 * The contract between the vision LLM and the app: what one garment's tags
 * look like. The model is asked for exactly this JSON (via JSON Schema), and
 * whatever comes back is validated with zod before anyone trusts it.
 */
import { z } from "zod";
import { parseModelJson } from "./llm/json.ts";
import { CATEGORY_IDS, COLOR_IDS, FIT_IDS, PATTERN_IDS, SEASON_IDS, VIBE_IDS } from "./taxonomy.ts";

/** Raw shape requested from the model. Kept free of transforms so it maps 1:1 to JSON Schema. */
export const ItemTagsSchema = z
  .object({
    name: z
      .string()
      .min(2)
      .max(40)
      .describe(
        "Short sentence-case display name: dominant color + garment, 2–4 words. e.g. 'Oatmeal crewneck', 'Long charcoal coat'.",
      ),
    category: z.enum(CATEGORY_IDS).describe("Garment category."),
    subcategory: z
      .string()
      .min(2)
      .max(30)
      .describe("Specific garment type in lowercase, preferably from the suggested list."),
    colors: z
      .array(z.enum(COLOR_IDS))
      .min(1)
      .max(3)
      .describe("1–3 colors from the palette, dominant first."),
    pattern: z.enum(PATTERN_IDS).describe("Surface pattern."),
    formality: z
      .number()
      .int()
      .min(1)
      .max(5)
      .describe(
        "1 athletic/lounge, 2 casual, 3 smart casual, 4 business/dressy, 5 formal/black tie.",
      ),
    seasons: z
      .array(z.enum(SEASON_IDS))
      .min(1)
      .max(4)
      .describe("Seasons this piece is comfortable in."),
    warmth: z
      .number()
      .int()
      .min(1)
      .max(5)
      .describe("1 hot-weather, 2 light, 3 mid-weight, 4 warm, 5 heavy winter."),
    fit: z.enum(FIT_IDS).describe("The garment's cut as designed, not how it fits a body."),
    vibe: z
      .array(z.enum(VIBE_IDS))
      .min(1)
      .max(3)
      .describe("1–3 aesthetic clusters, strongest first."),
    fabric: z
      .string()
      .min(2)
      .max(40)
      .describe("Best guess at the material in lowercase, e.g. 'wool blend', 'denim', 'nylon'."),
    brand: z
      .string()
      .min(1)
      .max(40)
      .nullable()
      .describe("Brand only if a logo or label is clearly legible, otherwise null."),
    top_edge: z
      .enum(["top", "right", "bottom", "left"])
      .describe(
        "The edge of the photo the piece's top faces (a neckline, collar, shoulders or waistband). 'top' when it stands upright, and always for shoes and accessories.",
      ),
  })
  .strict();

export type ItemTags = z.infer<typeof ItemTagsSchema>;

const SEASON_ORDER = new Map(SEASON_IDS.map((id, index) => [id, index]));
const NULLISH_BRANDS = new Set([
  "",
  "none",
  "null",
  "unknown",
  "n/a",
  "na",
  "unbranded",
  "no brand",
]);

function dedupe<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function collapseWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function sentenceCase(value: string): string {
  const text = collapseWhitespace(value);
  return text.charAt(0).toLocaleUpperCase("en-US") + text.slice(1);
}

/**
 * Cleans up a validated result without changing its meaning: whitespace,
 * casing, duplicates, canonical season order, and "unknown"-style brands.
 */
export function normalizeTags(tags: ItemTags): ItemTags {
  const brand = tags.brand === null ? null : collapseWhitespace(tags.brand);
  return {
    name: sentenceCase(tags.name),
    category: tags.category,
    subcategory: collapseWhitespace(tags.subcategory).toLocaleLowerCase("en-US"),
    colors: dedupe(tags.colors),
    pattern: tags.pattern,
    formality: tags.formality,
    seasons: dedupe(tags.seasons).sort(
      (a, b) => (SEASON_ORDER.get(a) ?? 0) - (SEASON_ORDER.get(b) ?? 0),
    ),
    warmth: tags.warmth,
    fit: tags.fit,
    vibe: dedupe(tags.vibe),
    fabric: collapseWhitespace(tags.fabric).toLocaleLowerCase("en-US"),
    brand: brand === null || NULLISH_BRANDS.has(brand.toLocaleLowerCase("en-US")) ? null : brand,
    // Only clothes have a way up; a shoe or a bag is shown as shot.
    top_edge: ["shoes", "accessory"].includes(tags.category) ? "top" : tags.top_edge,
  };
}

export type TagsParseResult =
  | { ok: true; tags: ItemTags }
  | { ok: false; reason: string };

/** Parses model text into validated, normalized tags, or explains what was wrong. */
export function parseTags(text: string): TagsParseResult {
  const json = parseModelJson(text);
  if (!json.ok) return json;

  const result = ItemTagsSchema.safeParse(json.value);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return { ok: false, reason: `Output did not match the schema: ${issues}.` };
  }
  return { ok: true, tags: normalizeTags(result.data) };
}

/**
 * JSON Schema for the model's structured-output mode. `$schema` is dropped
 * because providers reject unknown top-level keywords.
 */
export function itemTagsJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(ItemTagsSchema, { target: "draft-2020-12" }) as Record<
    string,
    unknown
  >;
  delete schema.$schema;
  return schema;
}
