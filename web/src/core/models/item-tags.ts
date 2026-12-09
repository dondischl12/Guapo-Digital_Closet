import { z } from "zod";
import { base64Encode, decodeWith, lossyArraySchema, lossyValueSchema } from "../support/wire";
import { GARMENT_COLORS } from "../taxonomy/garment-color";
import type { GarmentColor } from "../taxonomy/garment-color";
import {
  GARMENT_CATEGORIES,
  GARMENT_FITS,
  GARMENT_PATTERNS,
  SEASONS,
  VIBES,
} from "../taxonomy/taxonomy";
import type {
  GarmentCategory,
  GarmentFit,
  GarmentPattern,
  Season,
  Vibe,
} from "../taxonomy/taxonomy";

/**
 * What the `tag-item` Edge Function returns for one garment. The server has
 * already validated it against taxonomy.json with zod; decoding here is still
 * lenient so a newer server vocabulary degrades gracefully.
 */
export interface ItemTags {
  readonly name: string;
  readonly category: GarmentCategory;
  readonly subcategory: string;
  readonly colors: readonly GarmentColor[];
  readonly pattern: GarmentPattern | null;
  readonly formality: number;
  readonly seasons: readonly Season[];
  readonly warmth: number;
  readonly fit: GarmentFit | null;
  readonly vibes: readonly Vibe[];
  readonly fabric: string;
  readonly brand: string | null;
  /**
   * Which edge of the photo the piece's top faces; null from an older server.
   * Optional so tags made by hand can leave it out, as Swift's init defaults it.
   */
  readonly topEdge?: PhotoEdge | null;
}

/**
 * An edge of a photo. Pieces are often shot lying sideways on a bed; the
 * tagger says which edge the piece's top (neckline, waistband) faces, so the
 * cutout can be turned upright.
 */
export const PHOTO_EDGES = ["top", "right", "bottom", "left"] as const;
export type PhotoEdge = (typeof PHOTO_EDGES)[number];

/** Clockwise quarter turns that bring this edge to the top. */
export function quarterTurnsToUpright(edge: PhotoEdge): number {
  switch (edge) {
    case "top":
      return 0;
    case "right":
      return 3;
    case "bottom":
      return 2;
    case "left":
      return 1;
  }
}

/** `ItemTags` on the wire (and in `items.ai_tags`). */
export interface ItemTagsJson {
  readonly name: string;
  readonly category: GarmentCategory;
  readonly subcategory: string;
  readonly colors: readonly GarmentColor[];
  readonly pattern: GarmentPattern | null;
  readonly formality: number;
  readonly seasons: readonly Season[];
  readonly warmth: number;
  readonly fit: GarmentFit | null;
  readonly vibe: readonly Vibe[];
  readonly fabric: string;
  readonly brand: string | null;
  /** Written only when known. */
  readonly top_edge?: PhotoEdge;
}

const itemTagsSchema = z
  .object({
    name: z.string(),
    category: z.enum(GARMENT_CATEGORIES),
    subcategory: z.string().nullish(),
    colors: lossyArraySchema(GARMENT_COLORS),
    pattern: lossyValueSchema(GARMENT_PATTERNS),
    formality: z.number().int().nullish(),
    seasons: lossyArraySchema(SEASONS),
    warmth: z.number().int().nullish(),
    fit: lossyValueSchema(GARMENT_FITS),
    vibe: lossyArraySchema(VIBES),
    fabric: z.string().nullish(),
    brand: z.string().nullish(),
    top_edge: lossyValueSchema(PHOTO_EDGES),
  })
  .transform((raw): ItemTags => ({
    name: raw.name,
    category: raw.category,
    subcategory: raw.subcategory ?? "",
    colors: raw.colors,
    pattern: raw.pattern,
    formality: raw.formality ?? 2,
    seasons: raw.seasons,
    warmth: raw.warmth ?? 3,
    fit: raw.fit,
    vibes: raw.vibe,
    fabric: raw.fabric ?? "",
    brand: raw.brand ?? null,
    topEdge: raw.top_edge,
  }));

export function decodeItemTags(json: unknown): ItemTags {
  return decodeWith(itemTagsSchema, json, "the tags");
}

export function encodeItemTags(tags: ItemTags): ItemTagsJson {
  return {
    name: tags.name,
    category: tags.category,
    subcategory: tags.subcategory,
    colors: tags.colors,
    pattern: tags.pattern,
    formality: tags.formality,
    seasons: tags.seasons,
    warmth: tags.warmth,
    fit: tags.fit,
    vibe: tags.vibes,
    fabric: tags.fabric,
    brand: tags.brand,
    ...(tags.topEdge === undefined || tags.topEdge === null ? {} : { top_edge: tags.topEdge }),
  };
}

/** Request body for `tag-item`. */
export interface TagItemRequestJson {
  readonly image: { readonly mime_type: "image/jpeg"; readonly data: string };
}

/** @param jpeg The cutout flattened onto white, already downscaled. */
export function encodeTagItemRequest(jpeg: Uint8Array): TagItemRequestJson {
  return { image: { mime_type: "image/jpeg", data: base64Encode(jpeg) } };
}

/** Successful response from `tag-item`. */
export interface TagItemResponse {
  readonly tags: ItemTags;
  readonly model: string;
  readonly attempts: number;
  readonly latencyMs: number;
}

const tagItemResponseSchema = z.object({
  tags: itemTagsSchema,
  model: z.string(),
  attempts: z.number().int(),
  latency_ms: z.number().int(),
});

export function decodeTagItemResponse(json: unknown): TagItemResponse {
  const body = decodeWith(tagItemResponseSchema, json, "the tagger's answer");
  return {
    tags: body.tags,
    model: body.model,
    attempts: body.attempts,
    latencyMs: body.latency_ms,
  };
}

/** Error body every Edge Function returns on failure. */
export interface EdgeFunctionError {
  readonly error: { readonly code: string; readonly message: string };
  readonly requestId: string | null;
}

const edgeFunctionErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
  request_id: z.string().nullish(),
});

export function decodeEdgeFunctionError(json: unknown): EdgeFunctionError {
  const body = decodeWith(edgeFunctionErrorSchema, json, "the error");
  return { error: body.error, requestId: body.request_id ?? null };
}
