import { idleDays as idleDaysOf, STALE_AFTER_DAYS } from "../closet/freshness";
import { OUTFIT_SLOTS } from "../flat-lay/outfit-slot";
import type { OutfitSlot } from "../flat-lay/outfit-slot";
import { slotCategory } from "../flat-lay/outfit-slot";
import { itemKind, garmentRole, isMidLayer, layeringSlots } from "../looks/layering";
import type { Item } from "../models/item";
import { isAvailable } from "../models/item";
import { EMPTY_FIT_PROFILE } from "../models/records";
import type { FitProfile, WearStatsById } from "../models/records";
import type { CalendarDay } from "../support/calendar-day";
import { localizedStandardCompare } from "../support/text";
import type { Uuid } from "../support/wire";
import { categorySlot, currentSeason, rangeContains } from "../taxonomy/taxonomy";
import type { StyleContext, FitPreferences } from "./style-context";
import { contextFormality, fitPreferences, isRuledOut } from "./style-context";
import type { WeatherBrief } from "./weather";
import { allowsJacket, maxTopWarmth } from "./weather";

export type Relaxation = "weather" | "formality";

export interface CandidatePoolInit {
  readonly items: readonly Item[];
  readonly stats: WearStatsById;
  readonly today: CalendarDay;
  readonly context: StyleContext;
  readonly profile?: FitProfile;
  /** The zone "added on" dates are read in (an IANA name). */
  readonly timeZone: string;
}

/**
 * The hard filters: which pieces may appear in today's looks at all.
 *
 * Clean pieces only, nothing your own fit notes rule out, warm enough (and
 * not too warm) for the forecast, and inside the occasion's formality range.
 * If that leaves no way to make a look, the weather filter is relaxed first,
 * then formality, and `relaxed` says so, so the app can explain it.
 */
export class CandidatePool {
  readonly context: StyleContext;
  readonly preferences: FitPreferences;
  readonly today: CalendarDay;
  /** Every piece in the closet, filtered or not, for lookups. */
  readonly closet: ReadonlyMap<Uuid, Item>;
  /** Days since each piece was last worn (or added). */
  readonly idleDaysById: ReadonlyMap<Uuid, number>;
  /** Allowed pieces per slot, longest-waiting first. */
  readonly bySlot: ReadonlyMap<OutfitSlot, readonly Item[]>;
  /**
   * Each allowed piece's slot: a mid layer goes over a base top when one is
   * allowed today, and stands in as the top when none is (see `layering.ts`).
   */
  readonly slots: ReadonlyMap<Uuid, OutfitSlot>;
  readonly relaxed: ReadonlySet<Relaxation>;

  constructor(init: CandidatePoolInit) {
    this.context = init.context;
    this.today = init.today;
    this.preferences = fitPreferences(init.profile ?? EMPTY_FIT_PROFILE);
    const closet = new Map<Uuid, Item>();
    const idle = new Map<Uuid, number>();
    for (const item of init.items) {
      if (closet.has(item.id)) continue;
      closet.set(item.id, item);
      idle.set(item.id, idleDaysOf(item, init.stats.get(item.id), init.today, init.timeZone));
    }
    this.closet = closet;
    this.idleDaysById = idle;

    const attempts: readonly (readonly Relaxation[])[] = [
      [],
      ["weather"],
      ["weather", "formality"],
    ];
    let built: { bySlot: Map<OutfitSlot, Item[]>; slots: Map<Uuid, OutfitSlot> } = {
      bySlot: new Map(),
      slots: new Map(),
    };
    let relaxed = new Set<Relaxation>();
    for (const relaxing of attempts) {
      relaxed = new Set(relaxing);
      built = this.#build(init.items, relaxed);
      if (CandidatePool.#canMakeLook(built.bySlot)) break;
    }
    this.bySlot = built.bySlot;
    this.slots = built.slots;
    this.relaxed = relaxed;
  }

  candidates(slot: OutfitSlot): readonly Item[] {
    return this.bySlot.get(slot) ?? [];
  }

  /** Every allowed piece, in slot order. */
  choices(slot: OutfitSlot): readonly Item[] {
    const items = this.candidates(slot);
    if (slot === "top") return [...items, ...this.candidates("layer")];
    if (slot === "layer" && this.candidates("top").some((i) => itemKind(i) === "base"))
      return [...items, ...this.candidates("top").filter((i) => itemKind(i) === "shirt")];
    return items;
  }

  get allCandidates(): Item[] {
    return OUTFIT_SLOTS.flatMap((slot) => this.candidates(slot));
  }

  /** The slot this piece takes today (its category's slot when it isn't allowed). */
  slotOf(item: Item): OutfitSlot {
    return this.slots.get(item.id) ?? garmentRole(item);
  }

  idleDays(item: Item): number {
    return this.idleDaysById.get(item.id) ?? 0;
  }

  item(id: Uuid | null | undefined): Item | undefined {
    if (id === null || id === undefined) return undefined;
    return this.closet.get(id);
  }

  /** A look needs a top and bottoms, or a full-body piece. */
  get canMakeLook(): boolean {
    return CandidatePool.#canMakeLook(this.bySlot);
  }

  /** Whether any allowed piece has waited long enough to count for Rediscover. */
  get hasStalePieces(): boolean {
    return this.allCandidates.some((item) => this.idleDays(item) >= STALE_AFTER_DAYS);
  }

  static #canMakeLook(bySlot: ReadonlyMap<OutfitSlot, readonly Item[]>): boolean {
    const any = (slot: OutfitSlot) => (bySlot.get(slot)?.length ?? 0) > 0;
    return (any("top") && any("bottom")) || any("full_body");
  }

  // MARK: Filters

  #build(
    items: readonly Item[],
    relaxing: ReadonlySet<Relaxation>,
  ): { bySlot: Map<OutfitSlot, Item[]>; slots: Map<Uuid, OutfitSlot> } {
    const allowed = items.filter((item) => this.#allows(item, relaxing));
    const slots = layeringSlots(allowed);
    const result = new Map<OutfitSlot, Item[]>();
    for (const item of allowed) {
      const slot = slots.get(item.id) ?? categorySlot(item.category);
      const list = result.get(slot);
      if (list === undefined) result.set(slot, [item]);
      else list.push(item);
    }
    for (const list of result.values()) {
      list.sort((a, b) => {
        const aIdle = this.idleDays(a);
        const bIdle = this.idleDays(b);
        if (aIdle !== bIdle) return bIdle - aIdle;
        return localizedStandardCompare(a.name, b.name);
      });
    }
    return { bySlot: result, slots };
  }

  #allows(item: Item, relaxing: ReadonlySet<Relaxation>): boolean {
    // You asked for this piece: it's in, whatever the filters think.
    if (item.id === this.context.pinned) return true;
    if (!isAvailable(item) || isRuledOut(item)) return false;
    if (!relaxing.has("formality") && !this.#withinFormality(item)) return false;
    if (!relaxing.has("weather") && !this.#suitsWeather(item)) return false;
    return true;
  }

  #withinFormality(item: Item): boolean {
    if (item.formality === null) return true;
    const bounds = contextFormality(this.context);
    switch (slotCategory(garmentRole(item))) {
      case "top":
      case "bottom":
      case "full_body":
        return rangeContains(bounds, item.formality);
      case "shoes":
      case "outerwear":
      case "accessory":
        // A layer or shoe one step off is a deliberate contrast, not a mistake.
        return rangeContains({ min: bounds.min - 1, max: bounds.max + 1 }, item.formality);
    }
  }

  #suitsWeather(item: Item): boolean {
    const weather = this.context.weather;
    if (weather === null) {
      // No forecast: fall back to the season tags.
      const season = currentSeason(this.today);
      return item.seasons.length === 0 || item.seasons.includes(season);
    }
    return CandidatePool.suits(item, weather);
  }

  /** Whether a piece suits a forecast, before formality or anything else. */
  static suits(item: Item, weather: WeatherBrief): boolean {
    const subcategory = item.subcategory?.toLowerCase() ?? "";
    const named = (...words: string[]) => words.some((word) => subcategory.includes(word));
    const warmth = item.warmth ?? 3;
    switch (slotCategory(garmentRole(item))) {
      case "outerwear":
        // No layer on a warm dry day, and no heavy coat on a mild one.
        return allowsJacket(weather, item);
      case "top":
        if (isMidLayer(item)) {
          // Worn over a top, so it needs a day cool enough for two.
          return warmth <= maxTopWarmth(weather) + 1 && weather.lowC < 20;
        }
        return warmth <= maxTopWarmth(weather) + 1 && !(named("tank") && weather.highC < 15);
      case "full_body":
        return warmth <= maxTopWarmth(weather) + 1 && !(named("tank") && weather.highC < 15);
      case "bottom":
        return !(named("shorts") && weather.highC < 15);
      case "shoes":
        return !(named("sandal", "slide", "flip") && (weather.highC < 15 || weather.wet));
      case "accessory":
        return !(named("beanie", "scarf", "gloves") && weather.lowC >= 16);
    }
  }
}
