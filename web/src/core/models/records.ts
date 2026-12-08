// Smaller rows and payloads that travel between the app and Supabase.

import { z } from "zod";
import type { Occasion } from "../styling/occasion";
import { encodeWeatherWire } from "../styling/weather";
import type { WeatherWire, WeatherWireJson } from "../styling/weather";
import { maxCalendarDay } from "../support/calendar-day";
import type { CalendarDay } from "../support/calendar-day";
import { clip, trimmed } from "../support/text";
import { calendarDaySchema, decodeWith, uuidSchema } from "../support/wire";
import type { Uuid } from "../support/wire";
import type { IntRange } from "../taxonomy/taxonomy";

/**
 * Where an item's photos live in the private `closet` bucket.
 *
 * Paths always start with the owner's id in lowercase: storage policies and
 * the `items_paths_in_owner_folder` CHECK compare against Postgres's
 * `uuid::text`, which is lowercase.
 */
export const STORAGE_BUCKET = "closet";

export function itemFolder(owner: Uuid, item: Uuid): string {
  return `${owner.toLowerCase()}/items/${item.toLowerCase()}`;
}

export function originalPhotoPath(owner: Uuid, item: Uuid): string {
  return `${itemFolder(owner, item)}/original.jpg`;
}

export function cutoutPhotoPath(owner: Uuid, item: Uuid): string {
  return `${itemFolder(owner, item)}/cutout.png`;
}

// MARK: Wear stats

/** How often and how recently an item was worn (`public.item_wear_stats`). */
export interface WearStats {
  readonly itemId: Uuid;
  readonly wearCount: number;
  readonly lastWornOn: CalendarDay | null;
}

/** Stats per item id, the shape every closet computation takes. */
export type WearStatsById = ReadonlyMap<Uuid, WearStats>;

export interface WearStatsJson {
  readonly item_id: Uuid;
  readonly wear_count: number;
  readonly last_worn_on: string | null;
}

const wearStatsSchema = z
  .object({
    item_id: uuidSchema,
    wear_count: z.number().int(),
    last_worn_on: calendarDaySchema.nullish(),
  })
  .transform((row): WearStats => ({
    itemId: row.item_id,
    wearCount: row.wear_count,
    lastWornOn: row.last_worn_on ?? null,
  }));

/** Reads the `item_wear_stats` view's rows. */
export function decodeWearStatsRows(json: unknown): WearStats[] {
  return decodeWith(z.array(wearStatsSchema), json, "wear stats");
}

export function encodeWearStats(stats: WearStats): WearStatsJson {
  return {
    item_id: stats.itemId,
    wear_count: stats.wearCount,
    last_worn_on: stats.lastWornOn,
  };
}

/** Rows keyed by item id; the first row for an id wins. */
export function wearStatsById(rows: readonly WearStats[]): Map<Uuid, WearStats> {
  const map = new Map<Uuid, WearStats>();
  for (const row of rows) if (!map.has(row.itemId)) map.set(row.itemId, row);
  return map;
}

/** Stats after wearing the item on `day` (used for optimistic updates). */
export function recordingWear(stats: WearStats, day: CalendarDay): WearStats {
  return {
    itemId: stats.itemId,
    wearCount: stats.wearCount + 1,
    lastWornOn: maxCalendarDay(stats.lastWornOn ?? day, day),
  };
}

// MARK: Wear log

/** A row of `public.wear_log`, as returned by `log_wear`. */
export interface WearLogEntry {
  readonly id: Uuid;
  readonly wornOn: CalendarDay;
  readonly outfitId: Uuid | null;
  readonly itemIds: readonly Uuid[];
}

export interface WearLogEntryJson {
  readonly id: Uuid;
  readonly worn_on: string;
  readonly outfit_id: Uuid | null;
  readonly item_ids: readonly Uuid[];
}

const wearLogEntrySchema = z
  .object({
    id: uuidSchema,
    worn_on: calendarDaySchema,
    outfit_id: uuidSchema.nullish(),
    item_ids: z.array(uuidSchema),
  })
  .transform((row): WearLogEntry => ({
    id: row.id,
    wornOn: row.worn_on,
    outfitId: row.outfit_id ?? null,
    itemIds: row.item_ids,
  }));

export function decodeWearLogEntry(json: unknown): WearLogEntry {
  return decodeWith(wearLogEntrySchema, json, "a wear log entry");
}

export function encodeWearLogEntry(entry: WearLogEntry): WearLogEntryJson {
  return {
    id: entry.id,
    worn_on: entry.wornOn,
    outfit_id: entry.outfitId,
    item_ids: entry.itemIds,
  };
}

// MARK: Logging a wear

/** What a styled look carries onto the `outfits` row when you wear it. */
export interface OutfitMeta {
  readonly occasion: Occasion | null;
  readonly name: string | null;
  readonly reason: string | null;
  /** True for a look the stylist (or the on-phone stylist) built. */
  readonly generated: boolean;
  readonly weather: WeatherWire | null;
}

export const NO_OUTFIT_META: OutfitMeta = {
  occasion: null,
  name: null,
  reason: null,
  generated: false,
  weather: null,
};

/** Parameters for the `log_wear` RPC. */
export interface LogWearParamsJson {
  readonly p_item_ids: readonly Uuid[];
  readonly p_worn_on: CalendarDay;
  readonly p_occasion: Occasion | null;
  readonly p_name?: string;
  readonly p_reason?: string;
  readonly p_source?: "generated";
  readonly p_weather?: WeatherWireJson;
}

/**
 * Parameters for `log_wear`. The outfit details go only when present, so the
 * function's defaults (`source` = manual) still apply to a plain "wore it".
 */
export function encodeLogWearParams(
  itemIds: readonly Uuid[],
  wornOn: CalendarDay,
  meta: OutfitMeta = NO_OUTFIT_META,
): LogWearParamsJson {
  return {
    p_item_ids: itemIds.map((id) => id.toLowerCase()),
    p_worn_on: wornOn,
    p_occasion: meta.occasion,
    ...(meta.name === null ? {} : { p_name: clip(meta.name, 60) }),
    ...(meta.reason === null ? {} : { p_reason: clip(meta.reason, 400) }),
    ...(meta.generated ? { p_source: "generated" as const } : {}),
    ...(meta.weather === null ? {} : { p_weather: encodeWeatherWire(meta.weather) }),
  };
}

// MARK: Fit profile

/** Your body notes that shape every outfit (`public.fit_profile`). */
export interface FitProfile {
  readonly heightCm: number | null;
  /** e.g. "long torso", "prefer relaxed tops" */
  readonly notes: readonly string[];
  /** v2 try-on base photos. */
  readonly basePhotoPaths: readonly string[];
}

export const EMPTY_FIT_PROFILE: FitProfile = { heightCm: null, notes: [], basePhotoPaths: [] };
export const FIT_PROFILE_HEIGHT_RANGE: IntRange = { min: 100, max: 250 };
export const FIT_PROFILE_MAX_NOTES = 40;

export interface FitProfileJson {
  readonly height_cm: number | null;
  readonly notes: readonly string[];
  readonly base_photo_paths: readonly string[];
}

const fitProfileSchema = z
  .object({
    height_cm: z.number().int().nullish(),
    notes: z.array(z.string()).nullish(),
    base_photo_paths: z.array(z.string()).nullish(),
  })
  .transform((row): FitProfile => ({
    heightCm: row.height_cm ?? null,
    notes: row.notes ?? [],
    basePhotoPaths: row.base_photo_paths ?? [],
  }));

export function decodeFitProfile(json: unknown): FitProfile {
  return decodeWith(fitProfileSchema, json, "your fit profile");
}

export function encodeFitProfile(profile: FitProfile): FitProfileJson {
  return {
    height_cm: profile.heightCm,
    notes: profile.notes,
    base_photo_paths: profile.basePhotoPaths,
  };
}

/** Upsert body for the signed-in user's profile row. Leaves try-on photos alone. */
export interface FitProfileUpsertJson {
  readonly owner_id: Uuid;
  readonly height_cm: number | null;
  readonly notes: readonly string[];
}

export function encodeFitProfileUpsert(ownerId: Uuid, profile: FitProfile): FitProfileUpsertJson {
  return {
    owner_id: ownerId.toLowerCase(),
    height_cm: profile.heightCm,
    notes: profile.notes.map(trimmed).filter((note) => note !== ""),
  };
}
