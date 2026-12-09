import {
  CandidatePool,
  contextFormality,
  favoredVibes,
  LocalStylist,
  lookFilledSlots,
  localTimeZone,
  recordingWear,
  sampleCloset,
  SeededGenerator,
  todayIn,
  VIBES,
} from "../core";
import type {
  CalendarDay,
  FitCheckRequest,
  FitCheckResponse,
  FitCheckResponsePoint,
  FitCheckResult,
  FitProfile,
  Item,
  ItemStatus,
  ItemTags,
  OutfitMeta,
  StyleOutfit,
  StyleRequest,
  StyleResponse,
  TagItemResponse,
  WearStats,
} from "../core";
import type { ClosetBackend, ClosetFetch } from "./backend";
import { BackendError } from "./errors";
import type { PhotoUrls } from "./photoUrls";

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Cancelled", "AbortError"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Cancelled", "AbortError"));
      },
      { once: true },
    );
  });
}

function randomSeed(): number {
  return Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
}

/**
 * An in-memory backend seeded with the sample closet: the whole site runs
 * with no Supabase project (a fork, a local preview, a portfolio visitor).
 * Nothing persists past the tab. A port of the iOS DemoBackend: the
 * stylist and mirror check answer in the model's shape, so the real
 * request and response code runs end to end.
 */
export class DemoBackend implements ClosetBackend {
  readonly isDemo = true;
  private items: Item[];
  private readonly stats: Map<string, WearStats>;
  private profile: FitProfile;
  private readonly logged = new Set<string>();
  /** Photos added this visit, by storage path. */
  private readonly files = new Map<string, Blob>();
  readonly fitChecks: FitCheckResult[] = [];

  constructor(
    private readonly photos: PhotoUrls,
    /** Simulated latency, so loading states can be seen. */
    private readonly latencyMs = 350,
    private readonly timeZone = localTimeZone(),
  ) {
    const snapshot = sampleCloset(todayIn(timeZone), timeZone);
    this.items = [...snapshot.items];
    this.stats = new Map(snapshot.stats);
    this.profile = snapshot.fitProfile;
  }

  private pause(ms = this.latencyMs, signal?: AbortSignal): Promise<void> {
    return ms > 0 ? wait(ms, signal) : Promise.resolve();
  }

  async fetchCloset(): Promise<ClosetFetch> {
    await this.pause();
    return {
      items: [...this.items].sort((a, b) => b.createdAt - a.createdAt),
      stats: [...this.stats.values()],
    };
  }

  async fetchWearStats(): Promise<readonly WearStats[]> {
    await this.pause();
    return [...this.stats.values()];
  }

  async insert(item: Item): Promise<Item> {
    await this.pause();
    if (this.items.length >= 500) throw new BackendError({ kind: "closetFull" });
    this.items.push(item);
    return item;
  }

  async update(item: Item): Promise<Item> {
    await this.pause();
    const index = this.items.findIndex((i) => i.id === item.id);
    if (index < 0) throw new BackendError({ kind: "notFound" });
    this.items[index] = item;
    return item;
  }

  async setStatus(status: ItemStatus, itemId: string): Promise<void> {
    await this.pause();
    const index = this.items.findIndex((i) => i.id === itemId);
    const item = this.items[index];
    if (!item) throw new BackendError({ kind: "notFound" });
    this.items[index] = { ...item, status };
  }

  async delete(item: Item): Promise<void> {
    await this.pause();
    // The row only, like the real backend: the store removes the photos next.
    this.items = this.items.filter((i) => i.id !== item.id);
    this.stats.delete(item.id);
  }

  async logWear(itemIds: readonly string[], day: CalendarDay, _meta: OutfitMeta): Promise<void> {
    await this.pause();
    const ids = [...new Set(itemIds)].sort();
    // Same contract as the SQL function: the same look twice in a day is a no-op.
    const key = `${day}|${ids.join(",")}`;
    if (this.logged.has(key)) return;
    this.logged.add(key);
    for (const id of ids) {
      const current = this.stats.get(id) ?? { itemId: id, wearCount: 0, lastWornOn: null };
      this.stats.set(id, recordingWear(current, day));
    }
  }

  async uploadPhotos(item: Item, original: Blob, cutout: Blob): Promise<void> {
    await this.pause();
    this.files.set(item.imagePath, original);
    this.files.set(item.cutoutPath, cutout);
    this.photos.remember(item.imagePath, original);
    this.photos.remember(item.cutoutPath, cutout);
  }

  async downloadPhoto(path: string): Promise<Blob> {
    await this.pause();
    // The sample closet's pieces have no photos: only what this tab added.
    const file = this.files.get(path);
    if (!file) throw new BackendError({ kind: "notFound" });
    return file;
  }

  async replacePhoto(path: string, photo: Blob): Promise<void> {
    await this.pause();
    this.files.set(path, photo);
    this.photos.remember(path, photo);
  }

  deletePhotos(paths: readonly string[]): Promise<void> {
    for (const path of paths) {
      this.files.delete(path);
      this.photos.forget(path);
    }
    return Promise.resolve();
  }

  async tag(_jpeg: Blob, signal?: AbortSignal): Promise<TagItemResponse> {
    await this.pause(this.latencyMs > 0 ? 1200 : 0, signal);
    // No model in demo mode: a believable, clearly generic suggestion.
    const tags: ItemTags = {
      name: "New piece",
      category: "top",
      subcategory: "t-shirt",
      colors: ["white"],
      pattern: "solid",
      formality: 2,
      seasons: ["spring", "summer"],
      warmth: 2,
      fit: "regular",
      vibes: ["minimal"],
      fabric: "cotton",
      brand: null,
    };
    return { tags, model: "demo", attempts: 1, latencyMs: 1200 };
  }

  async fetchFitProfile(): Promise<FitProfile | null> {
    await this.pause();
    return this.profile;
  }

  async saveFitProfile(profile: FitProfile): Promise<void> {
    await this.pause();
    this.profile = profile;
  }

  /**
   * The on-device stylist answers in the model's shape, so refs, checks
   * and reranking all run for real.
   */
  async style(request: StyleRequest, signal?: AbortSignal): Promise<StyleResponse> {
    await this.pause(this.latencyMs > 0 ? 1600 : 0, signal);
    const allowed = new Set(request.refs.values());
    const pool = new CandidatePool({
      items: this.items.filter((item) => allowed.has(item.id)),
      stats: this.stats,
      today: todayIn(this.timeZone),
      context: request.styleContext,
      profile: this.profile,
      timeZone: this.timeZone,
    });
    const refs = new Map<string, string>();
    for (const [ref, id] of request.refs) if (!refs.has(id)) refs.set(id, ref);
    const generator = new SeededGenerator(randomSeed());
    const outfits: StyleOutfit[] = new LocalStylist(pool)
      .styledLooks(request.count, generator)
      .map((styled) => {
        const pieces: Record<string, string> = {};
        for (const slot of lookFilledSlots(styled.look)) {
          const id = styled.look[slot];
          const ref = id === undefined ? undefined : refs.get(id);
          if (ref !== undefined) pieces[slot] = ref;
        }
        return { pieces, name: styled.name, reason: styled.reason };
      });
    const context = request.styleContext;
    const favored = favoredVibes(context);
    return {
      outfits,
      readAs:
        context.request === null
          ? null
          : {
              formality: contextFormality(context),
              vibes: VIBES.filter((vibe) => favored.has(vibe)),
            },
      missing:
        request.mode === "inspo"
          ? [{ slot: null, description: "Demo mode can't read photos: this is your closest look" }]
          : [],
      model: "demo",
    };
  }

  /** A sample check from the pieces you named; it says it's a sample. */
  async fitCheck(request: FitCheckRequest, signal?: AbortSignal): Promise<FitCheckResponse> {
    await this.pause(this.latencyMs > 0 ? 2000 : 0, signal);
    const top = request.pieces.find((p) => p.slot === "top" || p.slot === "full_body");
    const bottom = request.pieces.find((p) => p.slot === "bottom");
    const shoes = request.pieces.find((p) => p.slot === "shoes");
    const points: FitCheckResponsePoint[] = [
      {
        x: 0.5,
        y: 0.3,
        kind: "works",
        title: "Shoulders sit clean",
        detail: "A sample point: a real check reads where seams land on you.",
        fix: null,
        ref: top?.ref ?? null,
      },
    ];
    if (bottom) {
      points.push({
        x: 0.48,
        y: 0.55,
        kind: "issue",
        title: "Watch the hem line",
        detail: `Where a top ends against the ${bottom.name.toLowerCase()} decides your proportions.`,
        fix: "Tuck the front to show the waist.",
        ref: top?.ref ?? null,
      });
    }
    if (shoes) {
      points.push({
        x: 0.5,
        y: 0.92,
        kind: "works",
        title: "Shoes anchor it",
        detail: `The ${shoes.name.toLowerCase()} set the tone for the rest.`,
        fix: null,
        ref: shoes.ref,
      });
    }
    return {
      verdict: bottom ? "adjust" : "works",
      headline: bottom ? "Sample check: close, with one small fix" : "Sample check: this one works",
      points,
      // One note to keep, so saving can be tried without a model.
      fitNotes: bottom ? [{ ref: top?.ref ?? null, note: "Sits best with a front tuck." }] : [],
      model: "demo",
    };
  }

  async saveFitCheck(result: FitCheckResult): Promise<void> {
    await this.pause();
    this.fitChecks.push(result);
  }
}
