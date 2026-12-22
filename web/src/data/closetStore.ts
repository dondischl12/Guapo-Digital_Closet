import { decodeItemRows, encodeItemRow, type Item } from "../core/models/item";
import type { ItemTags } from "../core/models/item-tags";
import {
  NO_OUTFIT_META,
  decodeWearStatsRows,
  encodeWearStats,
  recordingWear,
  wearStatsById,
  type OutfitMeta,
  type WearStats,
} from "../core/models/records";
import type { CalendarDay } from "../core/support/calendar-day";
import type { ItemStatus } from "../core/taxonomy/taxonomy";
import type { ClosetBackend } from "./backend";
import { BackendError, userMessage, type UserFacingError } from "./errors";
import { Store } from "./store";
import { AUTH_STORAGE_KEY } from "./supabase";

export type LoadPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "loaded" }
  | { readonly kind: "failed"; readonly error: UserFacingError };

export interface ClosetState {
  readonly items: readonly Item[];
  readonly stats: ReadonlyMap<string, WearStats>;
  readonly phase: LoadPhase;
  /** True once the server (not just the cache) has answered this session. */
  readonly isFresh: boolean;
}

const EMPTY: ClosetState = { items: [], stats: new Map(), phase: { kind: "idle" }, isFresh: false };

/**
 * The closet as the site sees it: items, wear stats and every change to them.
 * A port of the iOS app's ClosetStore. Edits are optimistic: the screen
 * updates first, the server second, and a failure rolls back and rethrows so
 * the screen can say why. Two counters keep overlapping work honest:
 *
 * - epoch, bumped on sign-out: work that started before it drops its result.
 * - changes, bumped as an edit starts and ends: a refresh that may predate an
 *   edit asks again instead of rolling the edit back on screen.
 */
export class ClosetStore extends Store<ClosetState> {
  private userId: string | null = null;
  private refreshing: Promise<void> | null = null;
  private epoch = 0;
  private changes = 0;
  private changesInFlight = 0;
  /** Photos whose item is gone but whose files couldn't be deleted yet. */
  private orphans = new Set<string>();

  constructor(private readonly backend: ClosetBackend) {
    super(EMPTY);
  }

  // MARK: Lifecycle

  /** Shows the cached closet at once, then refreshes from the server. */
  async activate(userId: string): Promise<void> {
    if (this.userId !== userId) {
      this.reset();
      this.userId = userId;
      const cached = readCache(userId);
      if (cached) this.setState({ ...EMPTY, ...cached, phase: { kind: "loaded" } });
      this.orphans = readOrphans(userId);
    }
    await this.refresh();
  }

  reset(): void {
    this.epoch++;
    this.refreshing = null;
    this.userId = null;
    this.orphans = new Set();
    this.setState(EMPTY);
  }

  /** Concurrent calls share one request. */
  refresh(): Promise<void> {
    this.refreshing ??= this.performRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async performRefresh(): Promise<void> {
    const epoch = this.epoch;
    if (this.state.items.length === 0) this.setState((s) => ({ ...s, phase: { kind: "loading" } }));
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const changesBefore = this.changes;
        const fetched = await this.backend.fetchCloset();
        if (epoch !== this.epoch) return;
        if (this.changes !== changesBefore || this.changesInFlight > 0) continue;
        this.setState((s) => ({
          ...s,
          items: fetched.items,
          stats: wearStatsById(fetched.stats),
          isFresh: true,
        }));
        this.persist();
        break;
      }
      this.setState((s) => ({ ...s, phase: { kind: "loaded" } }));
    } catch (error) {
      if (epoch !== this.epoch) return;
      this.setState((s) => ({
        ...s,
        phase: { kind: "failed", error: userMessage(error, "load your closet") },
      }));
      return;
    }
    await this.retryOrphans();
  }

  // MARK: Queries

  item(id: string): Item | undefined {
    return this.state.items.find((item) => item.id === id);
  }

  // MARK: Changes

  /** Uploads the photos first, then inserts the row, so a saved piece never points at missing files. */
  async add(item: Item, aiTags: ItemTags | null, original: Blob, cutout: Blob): Promise<Item> {
    return this.change(async (epoch) => {
      await this.backend.uploadPhotos(item, original, cutout);
      try {
        const saved = await this.backend.insert(item, aiTags);
        if (epoch !== this.epoch) return saved;
        this.setState((s) => ({
          ...s,
          items: [saved, ...s.items.filter((i) => i.id !== saved.id)],
        }));
        this.persist();
        return saved;
      } catch (error) {
        await this.removePhotos([item.imagePath, item.cutoutPath], epoch);
        throw error;
      }
    });
  }

  async saveStudio(item: Item, png: Blob): Promise<string> {
    return this.change(async (epoch) => {
      if (!this.backend.setCutout || this.item(item.id)?.cutoutPath !== item.cutoutPath)
        throw new BackendError({ kind: "notFound" });
      const path =
        item.cutoutPath.slice(0, item.cutoutPath.lastIndexOf("/") + 1) +
        "studio-" +
        crypto.randomUUID() +
        ".png";
      await this.backend.replacePhoto(path, png);
      if (epoch !== this.epoch) throw new BackendError({ kind: "notSignedIn" });
      const saved = await this.backend.setCutout(item, path);
      if (epoch !== this.epoch) throw new BackendError({ kind: "notSignedIn" });
      this.replace(saved);
      this.persist();
      if (item.cutoutPath !== item.imagePath) await this.removePhotos([item.cutoutPath], epoch);
      if (epoch !== this.epoch) throw new BackendError({ kind: "notSignedIn" });
      return path;
    });
  }

  async update(item: Item): Promise<void> {
    const previous = this.item(item.id);
    if (!previous) throw new BackendError({ kind: "notFound" });
    await this.change(async (epoch) => {
      this.replace(item);
      try {
        const saved = await this.backend.update(item);
        if (epoch !== this.epoch) return;
        this.replace(saved);
        this.persist();
      } catch (error) {
        if (epoch === this.epoch) this.replace(previous);
        throw error;
      }
    });
  }

  async setStatus(status: ItemStatus, id: string): Promise<void> {
    const item = this.item(id);
    if (!item || item.status === status) return;
    await this.change(async (epoch) => {
      this.replace({ ...item, status });
      try {
        await this.backend.setStatus(status, id);
        if (epoch === this.epoch) this.persist();
      } catch (error) {
        if (epoch === this.epoch) this.replace(item);
        throw error;
      }
    });
  }

  /** Removes the row, then its photos; photos that can't go now are retried after the next refresh. */
  async delete(item: Item): Promise<void> {
    const index = this.state.items.findIndex((i) => i.id === item.id);
    if (index < 0) return;
    await this.change(async (epoch) => {
      const previousStats = this.state.stats.get(item.id);
      this.setState((s) => {
        const stats = new Map(s.stats);
        stats.delete(item.id);
        return { ...s, items: s.items.filter((i) => i.id !== item.id), stats };
      });
      try {
        await this.backend.delete(item);
      } catch (error) {
        if (epoch === this.epoch) {
          this.setState((s) => {
            const items = [...s.items];
            items.splice(Math.min(index, items.length), 0, item);
            const stats = new Map(s.stats);
            if (previousStats) stats.set(item.id, previousStats);
            return { ...s, items, stats };
          });
        }
        throw error;
      }
      if (epoch !== this.epoch) return;
      this.persist();
      await this.removePhotos([item.imagePath, item.cutoutPath], epoch);
    });
  }

  /** Shows the new counts at once, then reconciles with the server (a repeat on the same day is ignored there). */
  async logWear(
    itemIds: readonly string[],
    day: CalendarDay,
    meta: OutfitMeta = NO_OUTFIT_META,
  ): Promise<void> {
    await this.change(async (epoch) => {
      const previous = this.state.stats;
      const next = new Map(previous);
      for (const id of new Set(itemIds)) {
        next.set(
          id,
          recordingWear(next.get(id) ?? { itemId: id, wearCount: 0, lastWornOn: null }, day),
        );
      }
      this.setState((s) => ({ ...s, stats: next }));
      try {
        await this.backend.logWear(itemIds, day, meta);
      } catch (error) {
        if (epoch === this.epoch) this.setState((s) => ({ ...s, stats: previous }));
        throw error;
      }
      const fresh = await this.backend.fetchWearStats().catch(() => null);
      if (epoch !== this.epoch) return;
      if (fresh) this.setState((s) => ({ ...s, stats: wearStatsById(fresh) }));
      this.persist();
    });
  }

  // MARK: Private

  private async change<T>(body: (epoch: number) => Promise<T>): Promise<T> {
    this.changes++;
    this.changesInFlight++;
    try {
      return await body(this.epoch);
    } finally {
      this.changes++;
      this.changesInFlight--;
    }
  }

  private replace(item: Item): void {
    this.setState((s) => ({ ...s, items: s.items.map((i) => (i.id === item.id ? item : i)) }));
  }

  private async removePhotos(paths: readonly string[], epoch: number): Promise<void> {
    try {
      await this.backend.deletePhotos(paths);
    } catch {
      if (epoch !== this.epoch) return;
      for (const path of paths) this.orphans.add(path);
      this.persistOrphans();
    }
  }

  private async retryOrphans(): Promise<void> {
    if (this.orphans.size === 0) return;
    const epoch = this.epoch;
    const paths = [...this.orphans].sort();
    try {
      await this.backend.deletePhotos(paths);
    } catch {
      return; // Next refresh.
    }
    if (epoch !== this.epoch) return;
    for (const path of paths) this.orphans.delete(path);
    this.persistOrphans();
  }

  private persist(): void {
    if (!this.userId || this.backend.isDemo) return;
    try {
      localStorage.setItem(
        cacheKey(this.userId),
        JSON.stringify({
          items: this.state.items.map(encodeItemRow),
          stats: [...this.state.stats.values()].map(encodeWearStats),
        }),
      );
    } catch {
      // Storage full: the next visit loads from the server.
    }
  }

  private persistOrphans(): void {
    if (!this.userId || this.backend.isDemo) return;
    localStorage.setItem(orphansKey(this.userId), JSON.stringify([...this.orphans]));
  }
}

const cacheKey = (userId: string) => `guapo.closet.v1.${userId}`;
const orphansKey = (userId: string) => `guapo.orphans.v1.${userId}`;

/** An unreadable cache (an older shape) is dropped and refetched. */
function readCache(userId: string): Pick<ClosetState, "items" | "stats"> | null {
  try {
    const raw = localStorage.getItem(cacheKey(userId));
    if (!raw) return null;
    const json = JSON.parse(raw) as { items?: unknown; stats?: unknown };
    return {
      items: decodeItemRows(json.items),
      stats: wearStatsById(decodeWearStatsRows(json.stats)),
    };
  } catch {
    localStorage.removeItem(cacheKey(userId));
    return null;
  }
}

function readOrphans(userId: string): Set<string> {
  try {
    const json = JSON.parse(localStorage.getItem(orphansKey(userId)) ?? "[]") as unknown;
    return new Set(
      Array.isArray(json) ? json.filter((p): p is string => typeof p === "string") : [],
    );
  } catch {
    return new Set();
  }
}

/** Every account's cached data on this browser, for sign-out. */
export function clearLocalData(): void {
  for (const key of Object.keys(localStorage)) {
    // The auth client owns its session and removes it on sign-out; clearing
    // it here would also sign out a person who just switched accounts.
    if (key.startsWith("guapo.") && key !== AUTH_STORAGE_KEY) localStorage.removeItem(key);
  }
  sessionStorage.clear();
}
