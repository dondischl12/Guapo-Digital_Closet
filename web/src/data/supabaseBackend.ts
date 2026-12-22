import type { SupabaseClient } from "@supabase/supabase-js";
import {
  decodeItemRow,
  decodeItemRows,
  encodeItemInsert,
  encodeItemStatusUpdate,
  encodeItemUpdate,
} from "../core/models/item";
import type { Item } from "../core/models/item";
import { decodeTagItemResponse } from "../core/models/item-tags";
import type { ItemTags, TagItemResponse } from "../core/models/item-tags";
import {
  STORAGE_BUCKET,
  decodeFitProfile,
  decodeWearStatsRows,
  encodeFitProfileUpsert,
  encodeLogWearParams,
} from "../core/models/records";
import type { FitProfile, OutfitMeta, WearStats } from "../core/models/records";
import {
  decodeFitCheckResponse,
  encodeFitCheckInsert,
  encodeFitCheckRequest,
} from "../core/styling/fit-check";
import type { FitCheckRequest, FitCheckResponse, FitCheckResult } from "../core/styling/fit-check";
import { decodeStyleResponse, encodeStyleRequest } from "../core/styling/style-wire";
import type { StyleRequest, StyleResponse } from "../core/styling/style-wire";
import type { CalendarDay } from "../core/support/calendar-day";
import type { ItemStatus } from "../core/taxonomy/taxonomy";
import type { ClosetBackend, ClosetFetch } from "./backend";
import type { BackendConfig } from "./config";
import { BackendError, fromNetworkError, fromPostgrestError, fromStorageError } from "./errors";
import { callFunction } from "./functions";
import { toBase64 } from "./photos";

const ITEM_COLUMNS =
  "id,created_at,image_path,cutout_path,name,category,subcategory,colors,pattern,formality,seasons," +
  "warmth,fit,vibe,fabric,brand,fit_notes,status,single_shoe";

/** Paths never change for an item, so its files can be cached for a year. */
const PHOTO_CACHE = "31536000";

interface PostgrestResult<T> {
  readonly data: T | null;
  readonly error: { readonly code?: string; readonly message: string } | null;
}

/** Runs a query, turning SDK and network errors into BackendError. */
async function run<T>(query: PromiseLike<PostgrestResult<T>>): Promise<T | null> {
  let result: PostgrestResult<T>;
  try {
    result = await query;
  } catch (error) {
    throw fromNetworkError(error);
  }
  if (result.error) {
    // supabase-js reports a dropped connection as a PostgREST error with no code.
    if (!result.error.code && /fetch|network/i.test(result.error.message)) {
      throw new BackendError({ kind: "offline" });
    }
    throw fromPostgrestError(result.error);
  }
  return result.data;
}

export class SupabaseBackend implements ClosetBackend {
  readonly isDemo = false;

  constructor(
    private readonly client: SupabaseClient,
    private readonly config: BackendConfig,
    private readonly ownerId: string,
  ) {}

  async fetchCloset(): Promise<ClosetFetch> {
    const [items, stats] = await Promise.all([
      run(this.client.from("items").select(ITEM_COLUMNS).order("created_at", { ascending: false })),
      this.fetchWearStats(),
    ]);
    return { items: decodeItemRows(items ?? []), stats };
  }

  async fetchWearStats(): Promise<readonly WearStats[]> {
    const rows = await run(
      this.client.from("item_wear_stats").select("item_id,wear_count,last_worn_on"),
    );
    return decodeWearStatsRows(rows ?? []);
  }

  async insert(item: Item, aiTags: ItemTags | null): Promise<Item> {
    const row = await run(
      this.client
        .from("items")
        .insert(encodeItemInsert(item, aiTags))
        .select(ITEM_COLUMNS)
        .single(),
    );
    return decodeItemRow(row);
  }

  async update(item: Item): Promise<Item> {
    const row = await run(
      this.client
        .from("items")
        .update(encodeItemUpdate(item))
        .eq("id", item.id)
        .select(ITEM_COLUMNS)
        .single(),
    );
    return decodeItemRow(row);
  }

  async setStatus(status: ItemStatus, itemId: string): Promise<void> {
    await run(this.client.from("items").update(encodeItemStatusUpdate(status)).eq("id", itemId));
  }

  async delete(item: Item): Promise<void> {
    await run(this.client.from("items").delete().eq("id", item.id));
  }

  async logWear(itemIds: readonly string[], day: CalendarDay, meta: OutfitMeta): Promise<void> {
    await run(this.client.rpc("log_wear", encodeLogWearParams(itemIds, day, meta)));
  }

  async uploadPhotos(item: Item, original: Blob, cutout: Blob): Promise<void> {
    await Promise.all([
      this.upload(item.imagePath, original, original.type || "image/jpeg"),
      this.upload(item.cutoutPath, cutout, cutout.type || "image/jpeg"),
    ]);
  }

  async downloadPhoto(path: string): Promise<Blob> {
    try {
      // Past the browser's cache: a photo replaced at the same path would
      // otherwise come back as it was for a year.
      const { data, error } = await this.client.storage
        .from(STORAGE_BUCKET)
        .download(path, {}, { cache: "no-store" });
      if (error) throw fromStorageError(error);
      return data;
    } catch (error) {
      throw error instanceof BackendError ? error : fromNetworkError(error);
    }
  }

  async replacePhoto(path: string, photo: Blob): Promise<void> {
    // The type the file's name says, as the bucket only takes PNG and JPEG.
    await this.upload(
      path,
      photo,
      path.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg",
    );
  }

  /** Writes a photo, over any file already at its path. */
  private async upload(path: string, blob: Blob, contentType: string): Promise<void> {
    try {
      const { error } = await this.client.storage.from(STORAGE_BUCKET).upload(path, blob, {
        cacheControl: PHOTO_CACHE,
        contentType,
        upsert: true,
      });
      if (error) throw fromStorageError(error);
    } catch (error) {
      throw error instanceof BackendError ? error : fromNetworkError(error);
    }
  }

  async deletePhotos(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) return;
    try {
      const { error } = await this.client.storage.from(STORAGE_BUCKET).remove([...paths]);
      if (error) throw fromStorageError(error);
    } catch (error) {
      throw error instanceof BackendError ? error : fromNetworkError(error);
    }
  }

  async setCutout(item: Item, path: string): Promise<Item> {
    const row = await run(
      this.client
        .from("items")
        .update({ cutout_path: path })
        .eq("id", item.id)
        .eq("cutout_path", item.cutoutPath)
        .select(ITEM_COLUMNS)
        .single(),
    );
    return decodeItemRow(row);
  }

  async reshoot(jpeg: Blob, signal: AbortSignal): Promise<Blob> {
    const reply = (await callFunction(
      this.client,
      this.config,
      "studio",
      { image: { mime_type: "image/jpeg", data: await toBase64(jpeg) } },
      signal,
    )) as { image: string };
    return new Blob([Uint8Array.from(atob(reply.image), (c) => c.charCodeAt(0))]);
  }

  async tag(jpeg: Blob, signal?: AbortSignal): Promise<TagItemResponse> {
    const data = await toBase64(jpeg);
    const json = await callFunction(
      this.client,
      this.config,
      "tag-item",
      { image: { mime_type: "image/jpeg", data } },
      signal,
    );
    return decodeTagItemResponse(json);
  }

  async fetchFitProfile(): Promise<FitProfile | null> {
    const rows = await run(
      this.client.from("fit_profile").select("height_cm,notes,base_photo_paths").limit(1),
    );
    const first = rows?.[0];
    return first ? decodeFitProfile(first) : null;
  }

  async saveFitProfile(profile: FitProfile): Promise<void> {
    await run(
      this.client
        .from("fit_profile")
        .upsert(encodeFitProfileUpsert(this.ownerId, profile), { onConflict: "owner_id" }),
    );
  }

  async style(request: StyleRequest, signal?: AbortSignal): Promise<StyleResponse> {
    const body = encodeStyleRequest(request);
    return decodeStyleResponse(await callFunction(this.client, this.config, "style", body, signal));
  }

  async fitCheck(request: FitCheckRequest, signal?: AbortSignal): Promise<FitCheckResponse> {
    const body = encodeFitCheckRequest(request);
    return decodeFitCheckResponse(
      await callFunction(this.client, this.config, "fit-check", body, signal),
    );
  }

  async saveFitCheck(result: FitCheckResult): Promise<void> {
    await run(this.client.from("fit_checks").insert(encodeFitCheckInsert(this.ownerId, result)));
  }
}
