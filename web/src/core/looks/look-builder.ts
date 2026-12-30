import { idleDays as idleDaysOf, STALE_AFTER_DAYS } from "../closet/freshness";
import { flatLayPiece } from "../flat-lay/flat-lay-layout";
import type { FlatLayPiece } from "../flat-lay/flat-lay-layout";
import type { OutfitSlot } from "../flat-lay/outfit-slot";
import type { Item } from "../models/item";
import { isAvailable } from "../models/item";
import type { WearStatsById } from "../models/records";
import type { CalendarDay } from "../support/calendar-day";
import { randomDouble } from "../support/stable-random";
import type { RandomNumberGenerator } from "../support/stable-random";
import { localizedStandardCompare } from "../support/text";
import type { Uuid } from "../support/wire";
import { categorySlot, currentSeason } from "../taxonomy/taxonomy";
import { compatible, itemKind, layeringSlots } from "./layering";
import type { Look } from "./look";
import { EMPTY_LOOK, lookFilledSlots, lookItemIds, lookSetting } from "./look";

/** Facts the Today screen turns into its italic one-liner. */
export interface LookNarrative {
  /** The piece that has waited longest, if it's notably stale. */
  readonly longestWaiting: Item | null;
  readonly longestWaitingDays: number;
  readonly staleCount: number;
  readonly pieceCount: number;
}

export interface SuggestOptions {
  /** Guarantees at least one piece idle for 30+ days when one exists. */
  readonly rediscover?: boolean;
  /**
   * Three states on purpose: on, off, or null (the default) to decide by
   * season (fall and winter add outerwear, and winter a layer over the top too).
   */
  readonly includeOuterwear?: boolean | null;
}

/**
 * v0's hand-built looks: no AI, just your closet, biased toward pieces you
 * haven't worn lately. v1 swaps `suggest` for LLM-generated outfits; the
 * candidates, swap options and narrative stay.
 */
export class LookBuilder {
  readonly #idle: ReadonlyMap<Uuid, number>;
  /** Each piece's slot, with mid layers over a base top when there is one (see `layering.ts`). */
  readonly #slots: ReadonlyMap<Uuid, OutfitSlot>;
  readonly #candidates = new Map<OutfitSlot, readonly Item[]>();

  constructor(
    readonly items: readonly Item[],
    readonly stats: WearStatsById,
    readonly today: CalendarDay,
    readonly timeZone: string,
  ) {
    this.#idle = new Map(
      items.map((item) => [item.id, idleDaysOf(item, stats.get(item.id), today, timeZone)]),
    );
    this.#slots = layeringSlots(items.filter(isAvailable));
  }

  /** The slot this piece takes in a look. */
  slotOf(item: Item): OutfitSlot {
    return this.#slots.get(item.id) ?? categorySlot(item.category);
  }

  idleDays(item: Item): number {
    return this.#idle.get(item.id) ?? 0;
  }

  item(id: Uuid | null | undefined): Item | undefined {
    if (id === null || id === undefined) return undefined;
    return this.items.find((item) => item.id === id);
  }

  /** Available pieces for a slot, in-season first, then longest-waiting first. */
  candidates(slot: OutfitSlot): readonly Item[] {
    const cached = this.#candidates.get(slot);
    if (cached !== undefined) return cached;
    const season = currentSeason(this.today);
    const inSeason = (item: Item) => item.seasons.length === 0 || item.seasons.includes(season);
    const sorted = this.items
      .filter((item) => isAvailable(item) && this.slotOf(item) === slot)
      .sort((a, b) => {
        const aSeason = inSeason(a);
        const bSeason = inSeason(b);
        if (aSeason !== bSeason) return aSeason ? -1 : 1;
        const aIdle = this.idleDays(a);
        const bIdle = this.idleDays(b);
        if (aIdle !== bIdle) return bIdle - aIdle;
        return localizedStandardCompare(a.name, b.name);
      });
    this.#candidates.set(slot, sorted);
    return sorted;
  }

  /** Alternatives for one slot, with the rest of the look locked. */
  swapOptions(slot: OutfitSlot, look: Look): Item[] {
    const options = [...this.candidates(slot)];
    if (slot === "top") options.push(...this.candidates("layer"));
    const top = this.item(look.top);
    if (slot === "layer" && top && itemKind(top) === "base")
      options.push(...this.candidates("top").filter((i) => itemKind(i) === "shirt"));
    return options.filter((option) => {
      const next = lookSetting(look, option.id, slot);
      return (
        !lookItemIds(look).includes(option.id) &&
        compatible(this.item(next.top), this.item(next.layer))
      );
    });
  }

  /** Which slots this closet can fill at all. */
  get availableSlots(): ReadonlySet<OutfitSlot> {
    return new Set(this.items.filter(isAvailable).map((item) => this.slotOf(item)));
  }

  /** Builds a look from what's clean and in season, weighted toward idle pieces. */
  suggest(generator: RandomNumberGenerator, options: SuggestOptions = {}): Look {
    let look = EMPTY_LOOK;
    const season = currentSeason(this.today);
    const wantsLayer = options.includeOuterwear ?? (season === "fall" || season === "winter");
    const has = (slot: OutfitSlot) => this.candidates(slot).length > 0;

    // Base: top + bottom when possible, otherwise a full-body piece.
    const slots: OutfitSlot[] = [];
    if (has("top") && has("bottom")) {
      slots.push("top", "bottom");
    } else if (has("full_body")) {
      slots.push("full_body");
    } else {
      slots.push(...(["top", "bottom"] as const).filter(has));
    }
    if (has("shoes")) slots.push("shoes");
    if (wantsLayer && has("outerwear")) slots.push("outerwear");
    if (season === "winter" && slots.includes("top") && has("layer")) slots.push("layer");

    // Rediscover: anchor the look on a stale piece first.
    if (options.rediscover === true) {
      const stale = slots
        .flatMap((slot) => this.candidates(slot))
        .filter((item) => this.idleDays(item) >= STALE_AFTER_DAYS);
      const anchor = this.weightedPick(stale, generator);
      if (anchor !== undefined) look = lookSetting(look, anchor.id, this.slotOf(anchor));
    }

    for (const slot of slots) {
      if (look[slot] !== undefined) continue;
      const pick = this.weightedPick(this.candidates(slot), generator);
      if (pick !== undefined) look = lookSetting(look, pick.id, slot);
    }
    return look;
  }

  /**
   * One weighted pick for a single slot: Today's accessory toggle and
   * "something else" in the swap sheet.
   */
  suggestPiece(
    slot: OutfitSlot,
    generator: RandomNumberGenerator,
    excluding: ReadonlySet<Uuid> = new Set(),
  ): Item | undefined {
    return this.weightedPick(
      this.candidates(slot).filter((item) => !excluding.has(item.id)),
      generator,
    );
  }

  /**
   * Random pick where weight grows with idle days, so fresh-to-you pieces
   * surface more often but nothing is ever excluded.
   */
  weightedPick(options: readonly Item[], generator: RandomNumberGenerator): Item | undefined {
    if (options.length === 0) return undefined;
    const weights = options.map((item) => Math.pow(this.idleDays(item) + 3, 1.15));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let target = randomDouble(generator, 0, total);
    for (const [index, option] of options.entries()) {
      target -= weights[index] ?? 0;
      if (target < 0) return option;
    }
    return options.at(-1);
  }

  // MARK: Narrative

  narrative(look: Look): LookNarrative {
    const pieces = lookItemIds(look).flatMap((id) => {
      const item = this.item(id);
      return item === undefined ? [] : [item];
    });
    // The first piece wins a tie, as Swift's `max(by:)` keeps it.
    let oldest: Item | null = null;
    for (const piece of pieces) {
      if (oldest === null || this.idleDays(oldest) < this.idleDays(piece)) oldest = piece;
    }
    const oldestDays = oldest === null ? 0 : this.idleDays(oldest);
    return {
      longestWaiting: oldestDays >= STALE_AFTER_DAYS ? oldest : null,
      longestWaitingDays: oldestDays,
      staleCount: pieces.filter((piece) => this.idleDays(piece) >= STALE_AFTER_DAYS).length,
      pieceCount: pieces.length,
    };
  }

  /** Flat-lay input for a look, in slot order. Unknown aspect ratios count as square. */
  flatLayPieces(look: Look, aspectRatios: ReadonlyMap<Uuid, number>): FlatLayPiece[] {
    return lookFilledSlots(look).flatMap((slot) => {
      const item = this.item(look[slot]);
      if (item === undefined) return [];
      return [
        flatLayPiece(
          item.id,
          slot,
          aspectRatios.get(item.id) ?? 1,
          item.singleShoe,
          item.subcategory,
        ),
      ];
    });
  }
}
