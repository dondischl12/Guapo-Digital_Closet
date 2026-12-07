/**
 * Contract tests: taxonomy.json is internally sound, and the database CHECK
 * constraints accept exactly the same values. If you add a category, fit,
 * pattern, season, status, color, vibe or occasion, this fails until the
 * migrations match it. (Subcategories are only suggestions, so the database
 * doesn't constrain them.)
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  CATEGORY_IDS,
  COLOR_IDS,
  COLORS,
  FIT_IDS,
  OCCASION_IDS,
  PATTERN_IDS,
  SEASON_IDS,
  STATUS_IDS,
  SUBCATEGORIES,
  VIBE_IDS,
} from "./taxonomy.ts";

/** items columns whose CHECK constraints mirror taxonomy.json. */
const TAXONOMY_COLUMNS = ["category", "pattern", "fit", "seasons", "status", "colors", "vibe"];

const MIGRATIONS_DIR = new URL("../../migrations/", import.meta.url);

async function allMigrationsSql(): Promise<string> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(MIGRATIONS_DIR)) {
    if (entry.isFile && entry.name.endsWith(".sql")) files.push(entry.name);
  }
  files.sort();
  const parts = await Promise.all(
    files.map((name) => Deno.readTextFile(new URL(name, MIGRATIONS_DIR))),
  );
  return parts.join("\n");
}

/** The body of the last `create table public.<table> (...)` in the migrations. */
function tableBody(sql: string, table: string): string {
  const pattern = new RegExp(`create table public\\.${table} \\(([\\s\\S]*?)\\n\\);`, "gi");
  const last = [...sql.matchAll(pattern)].at(-1);
  assert(last, `table ${table} not found in migrations`);
  return last[1]!;
}

/** Column and constraint definitions: the body split at top-level commas, comments removed. */
function definitions(body: string): string[] {
  const text = body.replace(/--[^\n]*/g, "");
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "'") {
      quoted = !quoted;
    } else if (quoted) {
      continue;
    } else if (char === "(" || char === "[") {
      depth++;
    } else if (char === ")" || char === "]") {
      depth--;
    } else if (char === "," && depth === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts;
}

/**
 * Values in a column's `in (...)` / `<@ array[...]` check, from its definition
 * in CREATE TABLE. The definition may span several lines.
 */
function checkValues(sql: string, table: string, column: string): string[] {
  const definition = definitions(tableBody(sql, table))
    .find((part) => new RegExp(`^${column}\\s`, "i").test(part));
  assert(definition, `column ${table}.${column} not found`);
  const list = /(?:\bin\s*\(|<@\s*array\[)([^)\]]*)[)\]]/i.exec(definition);
  assert(list, `no value list in the check for ${table}.${column}`);
  return list[1]!
    .split(",")
    .map((value) => value.trim().replace(/^'|'$/g, ""))
    .filter(Boolean);
}

/**
 * Values in the `check (<column> in (...))` of the constraint a migration
 * last added by this name, failing if a later migration dropped it again.
 * The occasion checks are added by ALTER TABLE (v1 replaced outfits' length
 * check), so they can't be read from CREATE TABLE like items' checks.
 */
function addedCheckValues(sql: string, constraint: string, column: string): string[] {
  const text = sql.replace(/--[^\n]*/g, "");
  const touches = [
    ...text.matchAll(
      new RegExp(`\\b(add|drop)\\s+constraint\\s+(?:if\\s+exists\\s+)?${constraint}\\b`, "gi"),
    ),
  ];
  const last = touches.at(-1);
  assert(last, `no migration adds ${constraint}`);
  assertEquals(last[1]!.toLowerCase(), "add", `${constraint} is dropped after it was last added`);
  const rest = text.slice(last.index! + last[0].length);
  const list = new RegExp(`^\\s*check\\s*\\(\\s*${column}\\s+in\\s*\\(([^)]*)\\)`, "i")
    .exec(rest);
  assert(list, `${constraint} is not a "check (${column} in (...))"`);
  return list[1]!
    .split(",")
    .map((value) => value.trim().replace(/^'|'$/g, ""))
    .filter(Boolean);
}

function assertUnique(values: readonly string[], label: string): void {
  assertEquals(new Set(values).size, values.length, `${label} has duplicate ids`);
}

Deno.test("taxonomy ids are unique, snake_case and non-empty", () => {
  for (
    const [label, values] of Object.entries({
      categories: CATEGORY_IDS,
      patterns: PATTERN_IDS,
      fits: FIT_IDS,
      seasons: SEASON_IDS,
      statuses: STATUS_IDS,
      vibes: VIBE_IDS,
      colors: COLORS.map((color) => color.id),
      occasions: OCCASION_IDS,
    })
  ) {
    assert(values.length > 0, `${label} is empty`);
    assertUnique(values, label);
    for (const id of values) assert(/^[a-z0-9_]+$/.test(id), `${label}: "${id}" is not snake_case`);
  }
});

Deno.test("every category has suggested subcategories", () => {
  for (const id of CATEGORY_IDS) {
    assert((SUBCATEGORIES[id]?.length ?? 0) > 0, `${id} has no subcategories`);
  }
});

Deno.test("every color has a valid hex and temperature", () => {
  for (const color of COLORS) {
    assert(/^#[0-9A-F]{6}$/.test(color.hex), `${color.id} hex ${color.hex}`);
    assert(["warm", "cool", "neutral"].includes(color.temperature), `${color.id} temperature`);
  }
});

Deno.test("database CHECK constraints match the taxonomy", async () => {
  const sql = await allMigrationsSql();
  assertEquals(checkValues(sql, "items", "category"), [...CATEGORY_IDS], "items.category");
  assertEquals(checkValues(sql, "items", "pattern"), [...PATTERN_IDS], "items.pattern");
  assertEquals(checkValues(sql, "items", "fit"), [...FIT_IDS], "items.fit");
  assertEquals(checkValues(sql, "items", "seasons"), [...SEASON_IDS], "items.seasons");
  assertEquals(checkValues(sql, "items", "status"), [...STATUS_IDS], "items.status");
  assertEquals(checkValues(sql, "items", "colors"), [...COLOR_IDS], "items.colors");
  assertEquals(checkValues(sql, "items", "vibe"), [...VIBE_IDS], "items.vibe");
});

Deno.test("the occasion CHECKs on outfits and fit_checks match the taxonomy", async () => {
  const sql = await allMigrationsSql();
  assertEquals(
    addedCheckValues(sql, "outfits_occasion_check", "occasion"),
    [...OCCASION_IDS],
    "outfits.occasion",
  );
  assertEquals(
    addedCheckValues(sql, "fit_checks_occasion_check", "occasion"),
    [...OCCASION_IDS],
    "fit_checks.occasion",
  );
});

Deno.test("addedCheckValues reads the last definition, and notices a later drop", () => {
  const sql = `
    alter table public.outfits add constraint outfits_occasion_check check (occasion in ('a'));
    -- add constraint outfits_occasion_check check (occasion in ('commented'))
    alter table public.outfits drop constraint outfits_occasion_check;
    alter table public.outfits
      add constraint outfits_occasion_check check (
        occasion in ('b', 'c')
      );`;
  assertEquals(addedCheckValues(sql, "outfits_occasion_check", "occasion"), ["b", "c"]);
  assertThrows(() =>
    addedCheckValues(
      `${sql}\nalter table public.outfits drop constraint outfits_occasion_check;`,
      "outfits_occasion_check",
      "occasion",
    )
  );
});

Deno.test("no migration changes a taxonomy CHECK outside CREATE TABLE, where it's read", async () => {
  // checkValues only reads CREATE TABLE. A later ALTER TABLE that redefines
  // one of these checks would leave it comparing stale values, so fail loudly
  // until this test learns to read the new definition.
  const sql = (await allMigrationsSql()).replace(/--[^\n]*/g, "");
  const columns = TAXONOMY_COLUMNS.join("|");
  const touchesTaxonomy = new RegExp(`\\b(?:${columns}|items_(?:${columns})_check)\\b`, "i");
  const alters = sql.match(
    /alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?public\.items\b[^;]*;/gi,
  );
  for (const statement of alters ?? []) {
    const changesCheck = /\b(?:check|constraint)\b/i.test(statement);
    assert(
      !(changesCheck && touchesTaxonomy.test(statement)),
      `teach taxonomy_test.ts to read this statement:\n${statement}`,
    );
  }
});
