import type { Item } from "../core/models/item";
import type { ItemTags, TagItemResponse } from "../core/models/item-tags";
import type { FitProfile, OutfitMeta, WearStats } from "../core/models/records";
import type { FitCheckRequest, FitCheckResponse, FitCheckResult } from "../core/styling/fit-check";
import type { StyleRequest, StyleResponse } from "../core/styling/style-wire";
import type { ItemStatus } from "../core/taxonomy/taxonomy";
import type { CalendarDay } from "../core/support/calendar-day";

/** Items (newest first) and their wear stats, fetched together. */
export interface ClosetFetch {
  readonly items: readonly Item[];
  readonly stats: readonly WearStats[];
}

/**
 * Everything the screens need from a server: the Supabase project, or the
 * in-memory sample closet in demo mode. The same seam as the iOS app's
 * ClosetBackend, so the stores never know which one they talk to.
 */
export interface ClosetBackend {
  readonly isDemo: boolean;
  fetchCloset(): Promise<ClosetFetch>;
  fetchWearStats(): Promise<readonly WearStats[]>;
  insert(item: Item, aiTags: ItemTags | null): Promise<Item>;
  update(item: Item): Promise<Item>;
  setStatus(status: ItemStatus, itemId: string): Promise<void>;
  /** The row only; the store removes the photos after it. */
  delete(item: Item): Promise<void>;
  logWear(itemIds: readonly string[], day: CalendarDay, meta: OutfitMeta): Promise<void>;
  /** Both of an item's photos, before its row is inserted. */
  uploadPhotos(item: Item, original: Blob, cutout: Blob): Promise<void>;
  /** One of the caller's photos, as stored. A missing one is BackendError notFound. */
  downloadPhoto(path: string): Promise<Blob>;
  /** Overwrites one of the caller's photos (the same picture, stored smaller). */
  replacePhoto(path: string, photo: Blob): Promise<void>;
  deletePhotos(paths: readonly string[]): Promise<void>;
  setCutout?(item: Item, path: string): Promise<Item>;
  reshoot?(jpeg: Blob, signal: AbortSignal): Promise<Blob>;
  tag(jpeg: Blob, signal?: AbortSignal): Promise<TagItemResponse>;
  fetchFitProfile(): Promise<FitProfile | null>;
  saveFitProfile(profile: FitProfile): Promise<void>;
  style(request: StyleRequest, signal?: AbortSignal): Promise<StyleResponse>;
  fitCheck(request: FitCheckRequest, signal?: AbortSignal): Promise<FitCheckResponse>;
  /** The written result of a mirror check, as a fit_checks row (never the photo). */
  saveFitCheck(result: FitCheckResult): Promise<void>;
}
