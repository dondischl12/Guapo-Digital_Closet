import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { type ItemTags, itemTagsJsonSchema, normalizeTags, parseTags } from "./item-tags.ts";
import { VALID_TAGS } from "./testing/fixtures.ts";
import { CATEGORY_IDS, COLOR_IDS } from "./taxonomy.ts";

Deno.test("parseTags accepts a valid answer", () => {
  const result = parseTags(JSON.stringify(VALID_TAGS));
  assert(result.ok);
  assertEquals(result.tags, VALID_TAGS);
});

Deno.test("parseTags unwraps a ```json fence", () => {
  const result = parseTags("```json\n" + JSON.stringify(VALID_TAGS) + "\n```");
  assert(result.ok);
});

Deno.test("parseTags rejects non-JSON with a reason", () => {
  const result = parseTags("Sure! Here are the tags: category top");
  assertFalse(result.ok);
  assertStringIncludes(result.reason, "not valid JSON");
});

Deno.test("parseTags rejects values outside the taxonomy", () => {
  const cases: Record<string, unknown>[] = [
    { ...VALID_TAGS, category: "hat" },
    { ...VALID_TAGS, colors: ["chartreuse"] },
    { ...VALID_TAGS, colors: [] },
    { ...VALID_TAGS, colors: ["black", "white", "grey", "navy"] },
    { ...VALID_TAGS, formality: 6 },
    { ...VALID_TAGS, formality: 2.5 },
    { ...VALID_TAGS, warmth: 0 },
    { ...VALID_TAGS, seasons: ["monsoon"] },
    { ...VALID_TAGS, fit: "baggy" },
    { ...VALID_TAGS, vibe: ["cottagecore"] },
  ];
  for (const candidate of cases) {
    const result = parseTags(JSON.stringify(candidate));
    assertFalse(result.ok, `expected rejection for ${JSON.stringify(candidate)}`);
  }
});

Deno.test("parseTags rejects missing and extra keys", () => {
  const { brand: _brand, ...missingBrand } = VALID_TAGS;
  assertFalse(parseTags(JSON.stringify(missingBrand)).ok);
  assertFalse(parseTags(JSON.stringify({ ...VALID_TAGS, confidence: 0.9 })).ok);
});

Deno.test("parseTags explains schema failures by path", () => {
  const result = parseTags(JSON.stringify({ ...VALID_TAGS, formality: 9 }));
  assertFalse(result.ok);
  assertStringIncludes(result.reason, "formality");
});

Deno.test("normalizeTags tidies casing, whitespace, duplicates and season order", () => {
  const messy: ItemTags = {
    ...VALID_TAGS,
    name: "  oatmeal   crewneck ",
    subcategory: " Crewneck ",
    colors: ["oatmeal", "oatmeal", "cream"],
    seasons: ["winter", "fall", "winter"],
    vibe: ["minimal", "minimal"],
    fabric: "Wool  Blend",
    brand: "  Uniqlo ",
  };
  assertEquals(normalizeTags(messy), {
    ...VALID_TAGS,
    name: "Oatmeal crewneck",
    subcategory: "crewneck",
    colors: ["oatmeal", "cream"],
    seasons: ["fall", "winter"],
    vibe: ["minimal"],
    fabric: "wool blend",
    brand: "Uniqlo",
  });
});

Deno.test("normalizeTags turns placeholder brands into null", () => {
  for (const brand of ["unknown", "N/A", "None", "unbranded"]) {
    assertEquals(normalizeTags({ ...VALID_TAGS, brand }).brand, null);
  }
});

Deno.test("JSON schema is provider-ready and mirrors the taxonomy", () => {
  const schema = itemTagsJsonSchema() as {
    type: string;
    required: string[];
    additionalProperties: boolean;
    properties: Record<string, { enum?: string[]; items?: { enum?: string[] } }>;
    $schema?: string;
  };
  assertEquals(schema.type, "object");
  assertEquals(schema.$schema, undefined);
  assertEquals(schema.additionalProperties, false);
  assertEquals(
    [...schema.required].sort(),
    [
      "brand",
      "category",
      "colors",
      "fabric",
      "fit",
      "formality",
      "name",
      "pattern",
      "seasons",
      "subcategory",
      "top_edge",
      "vibe",
      "warmth",
    ],
  );
  assertEquals(schema.properties.category?.enum, [...CATEGORY_IDS]);
  assertEquals(schema.properties.colors?.items?.enum, [...COLOR_IDS]);
});

Deno.test("top_edge says which way is up for clothes; shoes and accessories stay as shot", () => {
  const sideways = parseTags(JSON.stringify({ ...VALID_TAGS, top_edge: "right" }));
  assert(sideways.ok);
  assertEquals(sideways.tags.top_edge, "right");
  const shoe = parseTags(JSON.stringify({ ...VALID_TAGS, category: "shoes", top_edge: "left" }));
  assert(shoe.ok);
  assertEquals(shoe.tags.top_edge, "top");
  assertFalse(parseTags(JSON.stringify({ ...VALID_TAGS, top_edge: "diagonal" })).ok);
});
