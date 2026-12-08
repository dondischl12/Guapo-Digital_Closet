import { z } from "zod";
import type { EpochMs } from "../support/calendar-day";
import type { Uuid } from "../support/wire";
import {
  decodeWith,
  formatTimestamp,
  lossyArraySchema,
  lossyValueSchema,
  timestampSchema,
  uuidSchema,
} from "../support/wire";
import { GARMENT_COLORS } from "../taxonomy/garment-color";
import type { GarmentColor } from "../taxonomy/garment-color";
import {
  GARMENT_CATEGORIES,
  GARMENT_FITS,
  GARMENT_PATTERNS,
  ITEM_STATUSES,
  SEASONS,
  VIBES,
} from "../taxonomy/taxonomy";
import type {
  GarmentCategory,
  GarmentFit,
  GarmentPattern,
  ItemStatus,
  Season,
  Vibe,
} from "../taxonomy/taxonomy";
import type { ItemTags, ItemTagsJson } from "./item-tags";
import { encodeItemTags } from "./item-tags";

/** One photographed garment: a row in `public.items`. */
export interface Item {
  readonly id: Uuid;
  readonly createdAt: EpochMs;
  readonly imagePath: string;
  readonly cutoutPath: string;

  readonly name: string;
  readonly category: GarmentCategory;
  readonly subcategory: string | null;
  /** Dominant first, 1–3. */
  readonly colors: readonly GarmentColor[];
  readonly pattern: GarmentPattern | null;
  readonly formality: number | null;
  readonly seasons: readonly Season[];
  readonly warmth: number | null;
  readonly fit: GarmentFit | null;
  readonly vibes: readonly Vibe[];
  readonly fabric: string | null;
  readonly brand: string | null;
  readonly fitNotes: string | null;
  readonly status: ItemStatus;
  /** Shoes only: the photo shows one shoe, so the flat lay draws an offset pair. */
  readonly singleShoe: boolean;
}

/** What `makeItem` needs; everything else has Swift's defaults. */
export type ItemInit = Pick<
  Item,
  "id" | "createdAt" | "imagePath" | "cutoutPath" | "name" | "category" | "colors"
> &
  Partial<
    Omit<Item, "id" | "createdAt" | "imagePath" | "cutoutPath" | "name" | "category" | "colors">
  >;

export function makeItem(init: ItemInit): Item {
  return {
    id: init.id.toLowerCase(),
    createdAt: init.createdAt,
    imagePath: init.imagePath,
    cutoutPath: init.cutoutPath,
    name: init.name,
    category: init.category,
    subcategory: init.subcategory ?? null,
    colors: init.colors,
    pattern: init.pattern ?? null,
    formality: init.formality ?? null,
    seasons: init.seasons ?? [],
    warmth: init.warmth ?? null,
    fit: init.fit ?? null,
    vibes: init.vibes ?? [],
    fabric: init.fabric ?? null,
    brand: init.brand ?? null,
    fitNotes: init.fitNotes ?? null,
    status: init.status ?? "available",
    singleShoe: init.singleShoe ?? false,
  };
}

export function isAvailable(item: Item): boolean {
  return item.status === "available";
}

export function dominantColor(item: Item): GarmentColor | null {
  return item.colors[0] ?? null;
}

// MARK: - Wire format (PostgREST JSON, snake_case)

/** Everything the user can edit, as columns. Nulls are explicit so an update can clear a field. */
export interface ItemDescriptiveJson {
  readonly name: string;
  readonly category: GarmentCategory;
  readonly subcategory: string | null;
  readonly colors: readonly GarmentColor[];
  readonly pattern: GarmentPattern | null;
  readonly formality: number | null;
  readonly seasons: readonly Season[];
  readonly warmth: number | null;
  readonly fit: GarmentFit | null;
  readonly vibe: readonly Vibe[];
  readonly fabric: string | null;
  readonly brand: string | null;
  readonly fit_notes: string | null;
  readonly status: ItemStatus;
  readonly single_shoe: boolean;
}

/** A whole `items` row as the app knows it (for caches). */
export interface ItemRowJson extends ItemDescriptiveJson {
  readonly id: Uuid;
  readonly created_at: string;
  readonly image_path: string;
  readonly cutout_path: string;
}

/** Body for `insert into items`: the item plus the tagger's untouched suggestion. */
export interface ItemInsertJson extends ItemDescriptiveJson {
  readonly id: Uuid;
  readonly image_path: string;
  readonly cutout_path: string;
  readonly ai_tags: ItemTagsJson | null;
}

const itemRowSchema = z.object({
  id: uuidSchema,
  created_at: timestampSchema.nullish(),
  image_path: z.string(),
  cutout_path: z.string(),
  name: z.string(),
  category: z.enum(GARMENT_CATEGORIES),
  subcategory: z.string().nullish(),
  // Unknown values (a newer taxonomy on the server) are dropped rather than failing the whole closet.
  colors: lossyArraySchema(GARMENT_COLORS),
  pattern: lossyValueSchema(GARMENT_PATTERNS),
  formality: z.number().int().nullish(),
  seasons: lossyArraySchema(SEASONS),
  warmth: z.number().int().nullish(),
  fit: lossyValueSchema(GARMENT_FITS),
  vibe: lossyArraySchema(VIBES),
  fabric: z.string().nullish(),
  brand: z.string().nullish(),
  fit_notes: z.string().nullish(),
  status: lossyValueSchema(ITEM_STATUSES),
  single_shoe: z.boolean().nullish(),
});

/**
 * Reads a PostgREST `items` row. Unknown colors, patterns, seasons, fits,
 * vibes and statuses degrade instead of failing; an unknown category is
 * still an error, because a piece with no slot can't be shown.
 *
 * @param now Used when the row has no `created_at`.
 */
export function decodeItemRow(json: unknown, now: EpochMs = Date.now()): Item {
  const row = decodeWith(itemRowSchema, json, "a closet item");
  return {
    id: row.id,
    createdAt: row.created_at ?? now,
    imagePath: row.image_path,
    cutoutPath: row.cutout_path,
    name: row.name,
    category: row.category,
    subcategory: row.subcategory ?? null,
    colors: row.colors,
    pattern: row.pattern,
    formality: row.formality ?? null,
    seasons: row.seasons,
    warmth: row.warmth ?? null,
    fit: row.fit,
    vibes: row.vibe,
    fabric: row.fabric ?? null,
    brand: row.brand ?? null,
    fitNotes: row.fit_notes ?? null,
    status: row.status ?? "available",
    singleShoe: row.single_shoe ?? false,
  };
}

/** Reads a list of `items` rows; one bad row fails the list, as Swift's `[Item]` decoding does. */
export function decodeItemRows(json: unknown, now: EpochMs = Date.now()): Item[] {
  const rows = decodeWith(z.array(z.unknown()), json, "the closet");
  return rows.map((row) => decodeItemRow(row, now));
}

/** The user-editable columns. */
export function encodeItemDescriptiveFields(item: Item): ItemDescriptiveJson {
  return {
    name: item.name,
    category: item.category,
    subcategory: item.subcategory,
    colors: item.colors,
    pattern: item.pattern,
    formality: item.formality,
    seasons: item.seasons,
    warmth: item.warmth,
    fit: item.fit,
    vibe: item.vibes,
    fabric: item.fabric,
    brand: item.brand,
    fit_notes: item.fitNotes,
    status: item.status,
    single_shoe: item.singleShoe,
  };
}

/** The whole row, for a cache that `decodeItemRow` reads back. */
export function encodeItemRow(item: Item): ItemRowJson {
  return {
    id: item.id,
    created_at: formatTimestamp(item.createdAt),
    image_path: item.imagePath,
    cutout_path: item.cutoutPath,
    ...encodeItemDescriptiveFields(item),
  };
}

/**
 * Body for `insert into items`. `created_at` and `owner_id` are left to
 * database defaults (`owner_id` comes from `auth.uid()`).
 */
export function encodeItemInsert(item: Item, aiTags: ItemTags | null): ItemInsertJson {
  return {
    id: item.id,
    image_path: item.imagePath,
    cutout_path: item.cutoutPath,
    ...encodeItemDescriptiveFields(item),
    ai_tags: aiTags === null ? null : encodeItemTags(aiTags),
  };
}

/**
 * Body for `update items set … where id = …`: only user-editable columns,
 * so an update never rewrites the key or moves photos.
 */
export function encodeItemUpdate(item: Item): ItemDescriptiveJson {
  return encodeItemDescriptiveFields(item);
}

/** Body for a status-only change (laundry day), so it can't clobber other edits. */
export function encodeItemStatusUpdate(status: ItemStatus): { readonly status: ItemStatus } {
  return { status };
}
