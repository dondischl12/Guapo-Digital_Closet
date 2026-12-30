import { compatible } from "../looks/layering";
import { STALE_AFTER_DAYS } from "../closet/freshness";
import { OUTFIT_SLOTS } from "../flat-lay/outfit-slot";
import type { OutfitSlot } from "../flat-lay/outfit-slot";
import type { Look, SlotPieces } from "../looks/look";
import { EMPTY_LOOK, lookFilledSlots, lookItemIds, lookKey, lookSetting } from "../looks/look";
import type { Item } from "../models/item";
import { randomDouble } from "../support/stable-random";
import type { RandomNumberGenerator } from "../support/stable-random";
import { localizedStandardCompare } from "../support/text";
import type { Uuid } from "../support/wire";
import { currentSeason, rangeContains } from "../taxonomy/taxonomy";
import type { CandidatePool } from "./candidate-pool";
import { lookName, lookReason } from "./look-copy";
import type { OutfitPieces, RubricDimension, RubricScore } from "./outfit-rubric";
import { dimensionWeight, OutfitRubric, RUBRIC_DIMENSIONS } from "./outfit-rubric";
import type { StyleContext } from "./style-context";
import { wantsComfort } from "./style-context";
import type { StyledLook } from "./style-wire";
import { layerWarmth, needsLayer } from "./weather";

/** A look with its rubric score. */
export interface ScoredLook {
  readonly look: Look;
  readonly score: number;
}

/**
 * One alternative in the swap sheet: the piece, how the look scores with
 * it, and the one or two reasons it ranks where it does.
 */
export interface SwapOption {
  readonly item: Item;
  readonly score: number;
  readonly highlights: readonly string[];
}

/**
 * Why an outfit can't be shown as-is (used to check the stylist model's
 * answers on the device too, belt and braces).
 */
export type LookProblem =
  | { readonly kind: "unknownPiece" }
  | { readonly kind: "wrongSlot"; readonly slot: OutfitSlot }
  | { readonly kind: "noBase" }
  | { readonly kind: "noShoes" }
  | { readonly kind: "missingPinned" }
  | { readonly kind: "nothingRediscovered" };

/**
 * Builds and ranks looks on the device with the rubric: the offline (and
 * demo) stylist, the swap sheet's ranking, and the layer to add when the
 * weather turns. The stylist model does the creative work when it's
 * reachable; this keeps every feature working when it isn't.
 */
export class LocalStylist {
  readonly rubric: OutfitRubric;

  constructor(readonly pool: CandidatePool) {
    this.rubric = OutfitRubric.fromPool(pool);
  }

  // MARK: Scoring

  /** The look's ids as items; unknown ids are left out. */
  pieces(look: SlotPieces): OutfitPieces {
    const result: Partial<Record<OutfitSlot, Item>> = {};
    for (const slot of lookFilledSlots(look)) {
      const item = this.pool.item(look[slot]);
      if (item !== undefined) result[slot] = item;
    }
    return result;
  }

  score(look: SlotPieces): RubricScore {
    return this.rubric.score(this.pieces(look));
  }

  // MARK: Checking

  /**
   * Structure and today's constraints. Unknown pieces and wrong slots come
   * first; an empty answer means the look is fine to show.
   */
  problems(pieces: SlotPieces): LookProblem[] {
    const problems: LookProblem[] = [];
    const ids = lookItemIds(pieces);
    for (const slot of lookFilledSlots(pieces)) {
      const item = this.pool.item(pieces[slot]);
      if (item === undefined) {
        problems.push({ kind: "unknownPiece" });
        continue;
      }
      if (this.pool.slotOf(item) !== slot && !this.pool.choices(slot).some((i) => i.id === item.id))
        problems.push({ kind: "wrongSlot", slot });
    }
    if (!compatible(this.pool.item(pieces.top), this.pool.item(pieces.layer)))
      problems.push({ kind: "noBase" });
    const separates = pieces.top !== undefined && pieces.bottom !== undefined;
    const fullBody = pieces.full_body !== undefined;
    if (
      separates === fullBody ||
      (fullBody && (pieces.top !== undefined || pieces.bottom !== undefined))
    ) {
      problems.push({ kind: "noBase" });
    }
    if (pieces.shoes === undefined && this.pool.candidates("shoes").length > 0) {
      problems.push({ kind: "noShoes" });
    }
    const pinned = this.pool.context.pinned;
    if (pinned !== null && !ids.includes(pinned)) problems.push({ kind: "missingPinned" });
    if (
      this.pool.context.rediscover &&
      this.pool.hasStalePieces &&
      !ids.some((id) => (this.pool.idleDaysById.get(id) ?? 0) >= STALE_AFTER_DAYS)
    ) {
      problems.push({ kind: "nothingRediscovered" });
    }
    return problems;
  }

  // MARK: Building

  /**
   * Up to `count` distinct looks, best first. `variety` above zero trades a
   * little score for not always landing on the same answer (shuffle).
   */
  looks(count: number, generator: RandomNumberGenerator, variety = 0.03): ScoredLook[] {
    if (!this.pool.canMakeLook || count <= 0) return [];
    const seen = new Set<string>();
    const scored: ScoredLook[] = [];
    for (let attempt = 0; attempt < 240; attempt += 1) {
      const look = this.#sample(generator);
      if (this.problems(look).length > 0) continue;
      const key = lookKey(look);
      if (seen.has(key)) continue;
      seen.add(key);
      scored.push({ look, score: this.score(look).total });
    }
    // One pass of coordinate ascent on the best few: try every piece in every slot.
    const seeds = byScoreDescending(scored).slice(0, 12);
    for (const seed of seeds) {
      const improved = this.#climb(seed);
      const key = lookKey(improved.look);
      if (seen.has(key)) continue;
      seen.add(key);
      scored.push(improved);
    }
    return this.#pick(count, scored, variety, generator);
  }

  #combinations(): ScoredLook[] | null {
    const pool = this.pool;
    const pinned = pool.item(pool.context.pinned);
    const pin = pinned ? pool.slotOf(pinned) : null;
    const forecast = pool.context.weather;
    const season = currentSeason(pool.today);
    const cool = forecast ? forecast.lowC < 17 : season === "winter" || season === "fall";
    const coat = forecast ? needsLayer(forecast) : cool;
    const results: ScoredLook[] = [];
    for (const base of [["top", "bottom"], ["full_body"]] as OutfitSlot[][]) {
      const slots: OutfitSlot[] = [...base, "shoes", "outerwear", "layer", "accessory"];
      if (base.includes("full_body") && pin !== "layer") slots.splice(slots.indexOf("layer"), 1);
      const choices = slots.map((slot) => {
        if (slot === pin) return [pool.context.pinned];
        const ids = pool.choices(slot).map((i) => i.id);
        switch (slot) {
          case "shoes":
            return ids.length ? ids : [null];
          case "outerwear":
            return coat ? [null, ...ids] : [null];
          case "layer":
            return cool ? [null, ...ids] : [null];
          case "accessory":
            return pool.context.rediscover ? [null, ...ids] : [null];
          default:
            return ids;
        }
      });
      if (choices.some((ids) => !ids.length)) continue;
      const size = choices.reduce((n, ids) => Math.min(513, n * ids.length), 1);
      if (size + results.length > 512) return null;
      for (let index = 0; index < size; index++) {
        let offset = index,
          look = EMPTY_LOOK;
        for (const [i, slot] of slots.entries()) {
          const ids = choices[i] ?? [null];
          look = lookSetting(look, ids[offset % ids.length] ?? null, slot);
          offset = Math.floor(offset / ids.length);
        }
        if (!this.problems(look).length) results.push({ look, score: this.score(look).total });
      }
    }
    return results;
  }

  /** The slots a look should fill today. */
  #slots(generator: RandomNumberGenerator): OutfitSlot[] {
    const pool = this.pool;
    const slots: OutfitSlot[] = [];
    const canSeparates = pool.candidates("top").length > 0 && pool.candidates("bottom").length > 0;
    const canFullBody = pool.candidates("full_body").length > 0;
    const pinnedItem = pool.item(pool.context.pinned);
    const pinnedSlot = pinnedItem === undefined ? null : pool.slotOf(pinnedItem);
    let wantsFullBody: boolean;
    if (pinnedSlot === "full_body") {
      wantsFullBody = true;
    } else if (pinnedSlot === "top" || pinnedSlot === "bottom" || !canFullBody) {
      wantsFullBody = false;
    } else {
      // The dice are only rolled when both are possible, as in Swift's `||`.
      wantsFullBody = !canSeparates || randomDouble(generator, 0, 1) < 0.25;
    }
    slots.push(...(wantsFullBody ? (["full_body"] as const) : (["top", "bottom"] as const)));
    if (pool.candidates("shoes").length > 0) slots.push("shoes");
    const season = currentSeason(pool.today);
    const weather = pool.context.weather;
    const wantsLayer =
      weather === null ? season === "fall" || season === "winter" : needsLayer(weather);
    const optional = !weather || (weather.lowC >= 5 && !weather.wet && !weather.windy);
    const addJacket = wantsLayer && (!optional || randomDouble(generator, 0, 1) < 0.55);
    if ((addJacket || pinnedSlot === "outerwear") && pool.candidates("outerwear").length > 0) {
      slots.push("outerwear");
    }
    // A layer over the top on a cool day, and sometimes on a mild one.
    const lowC =
      weather === null ? (season === "winter" ? 4 : season === "fall" ? 12 : 20) : weather.lowC;
    const layerChance = lowC < 12 ? 0.85 : lowC < 17 ? 0.5 : 0;
    // The dice are rolled unless the layer is pinned, as in Swift's `||`.
    const wantsMidLayer = pinnedSlot === "layer" || randomDouble(generator, 0, 1) < layerChance;
    if (
      wantsMidLayer &&
      (!wantsFullBody || pinnedSlot === "layer") &&
      pool.candidates("layer").length > 0
    ) {
      slots.push("layer");
    }
    if (pinnedSlot === "accessory") slots.push("accessory");
    return slots;
  }

  #sample(generator: RandomNumberGenerator): Look {
    const pool = this.pool;
    let look = EMPTY_LOOK;
    const pinned = pool.item(pool.context.pinned);
    if (pinned !== undefined) look = lookSetting(look, pinned.id, pool.slotOf(pinned));
    const slots = this.#slots(generator);
    const isStaleId = (id: Uuid) => (pool.idleDaysById.get(id) ?? 0) >= STALE_AFTER_DAYS;
    if (pool.context.rediscover && !lookItemIds(look).some(isStaleId)) {
      const stale = slots
        .filter((slot) => look[slot] === undefined)
        .flatMap((slot) => pool.candidates(slot))
        .filter((item) => pool.idleDays(item) >= STALE_AFTER_DAYS);
      const anchor = this.#weightedPick(stale, generator);
      if (anchor !== undefined) look = lookSetting(look, anchor.id, pool.slotOf(anchor));
    }
    for (const slot of slots) {
      if (look[slot] !== undefined) continue;
      look = lookSetting(look, this.#weightedPick(pool.choices(slot), generator)?.id ?? null, slot);
    }
    return look;
  }

  #climb(start: ScoredLook): ScoredLook {
    let best = start;
    for (const slot of lookFilledSlots(best.look)) {
      if ((best.look[slot] ?? null) === this.pool.context.pinned) continue;
      for (const candidate of this.pool.choices(slot)) {
        if (lookItemIds(best.look).includes(candidate.id)) continue;
        const next = lookSetting(best.look, candidate.id, slot);
        if (this.problems(next).length > 0) continue;
        const total = this.score(next).total;
        if (total > best.score) best = { look: next, score: total };
      }
    }
    return best;
  }

  /**
   * Best first, each new look differing from the ones before it in at
   * least two pieces when the closet allows.
   */
  #pick(
    count: number,
    scored: readonly ScoredLook[],
    variety: number,
    generator: RandomNumberGenerator,
  ): ScoredLook[] {
    let remaining = byScoreDescending(scored).slice(0, 40);
    const chosen: ScoredLook[] = [];
    for (const minimumDifference of [2, 1]) {
      while (chosen.length < count) {
        const eligible = remaining.filter((candidate) =>
          chosen.every(
            (picked) => lookDifference(picked.look, candidate.look) >= minimumDifference,
          ),
        );
        const next = softmaxPick(eligible, variety, generator);
        if (next === undefined) break;
        chosen.push(next);
        const nextKey = lookKey(next.look);
        remaining = remaining.filter((candidate) => lookKey(candidate.look) !== nextKey);
      }
    }
    return byScoreDescending(chosen);
  }

  /** Freshness-weighted random pick, so sampling explores pieces you haven't worn. */
  #weightedPick(options: readonly Item[], generator: RandomNumberGenerator): Item | undefined {
    if (options.length === 0) return undefined;
    const weights = options.map((item) => Math.pow(this.pool.idleDays(item) + 3, 1.15));
    let target = randomDouble(generator, 0, sum(weights));
    for (const [index, option] of options.entries()) {
      target -= weights[index] ?? 0;
      if (target < 0) return option;
    }
    return options.at(-1);
  }

  // MARK: Swap

  /**
   * Every allowed alternative for one slot with the rest of the look
   * locked, best first, each with what it does better than the current piece.
   */
  swapOptions(slot: OutfitSlot, look: Look): SwapOption[] {
    const currentScore = this.rubric.score(this.pieces(look));
    const ids = lookItemIds(look);
    const hadPiece = look[slot] !== undefined;
    return this.pool
      .choices(slot)
      .filter((candidate) => {
        const next = lookSetting(look, candidate.id, slot);
        return compatible(this.pool.item(next.top), this.pool.item(next.layer));
      })
      .filter((candidate) => candidate.id !== look[slot] && !ids.includes(candidate.id))
      .map((candidate) => {
        const nextScore = this.rubric.score(this.pieces(lookSetting(look, candidate.id, slot)));
        return {
          item: candidate,
          score: nextScore.total,
          highlights: this.#highlights(candidate, currentScore, nextScore, hadPiece),
        };
      })
      .sort((a, b) => {
        if (a.score !== b.score) return b.score - a.score;
        return localizedStandardCompare(a.item.name, b.item.name);
      });
  }

  #highlights(item: Item, before: RubricScore, after: RubricScore, hadPiece: boolean): string[] {
    const notes: string[] = [];
    const idle = this.pool.idleDays(item);
    if (idle >= STALE_AFTER_DAYS) notes.push(`Waiting ${idle} days`);
    if (!hadPiece) return notes;
    // Weighted gain per dimension, biggest first. Freshness already has its own note.
    const gains: { dimension: RubricDimension; gain: number }[] = [];
    for (const dimension of RUBRIC_DIMENSIONS) {
      if (dimension === "freshness") continue;
      const delta = after.dimensions[dimension] - before.dimensions[dimension];
      if (delta > 0.04) gains.push({ dimension, gain: delta * dimensionWeight(dimension) });
    }
    gains.sort((a, b) => b.gain - a.gain);
    for (const entry of gains) {
      if (notes.length >= 2) break;
      notes.push(dimensionPhrase(entry.dimension, this.pool.context));
    }
    return notes;
  }

  // MARK: Weather turns

  /**
   * The layer to add (or the warmer one to swap in) when the forecast
   * changes, keeping the rest of the look. Undefined when the look already suits it.
   */
  layer(look: Look): Item | undefined {
    const weather = this.pool.context.weather;
    if (weather === null || !needsLayer(weather)) return undefined;
    if (this.rubric.weatherFit(this.pieces(look), weather) >= 0.95) return undefined;
    const wanted = layerWarmth(weather);
    const current = this.pool.item(look.outerwear);
    if (current !== undefined && rangeContains(wanted, current.warmth ?? 3)) return undefined;
    const options = this.swapOptions("outerwear", look);
    return options.find((option) => rangeContains(wanted, option.item.warmth ?? 3))?.item;
  }

  recommendations(
    proposals: readonly StyledLook[],
    previous: readonly Look[],
    generator: RandomNumberGenerator,
  ): StyledLook[] {
    let candidates = proposals.map((p) => ({ look: p.look, score: p.score + 0.035 }));
    const known = new Map(proposals.map((p) => [lookKey(p.look), p]));
    if (!proposals.length || this.pool.context.request === null) {
      const local = this.#combinations() ?? this.looks(12, generator, 0.008);
      for (const option of local) if (!known.has(lookKey(option.look))) candidates.push(option);
    }
    const recent = new Set(previous.map(lookKey));
    const selected: StyledLook[] = [];
    const names = new Set(proposals.map((p) => p.name));
    const best = Math.max(...candidates.map((c) => c.score));
    candidates = candidates.filter((c) => c.score >= best - 0.115);
    const similarity = (a: Look, b: Look) => {
      const same = (a.layer ?? a.top ?? a.full_body) === (b.layer ?? b.top ?? b.full_body);
      if (same && a.bottom === b.bottom) return 0.085;
      if (same) return 0.026;
      return lookDifference(a, b) < 2 ? 0.014 : 0;
    };
    const utility = (c: ScoredLook) =>
      c.score -
      Math.max(0, ...selected.map((p) => similarity(c.look, p.look))) -
      (recent.has(lookKey(c.look)) ? 0.12 : 0);
    while (selected.length < 3 && candidates.length) {
      const winner = candidates.reduce((a, b) => (utility(b) > utility(a) ? b : a));
      candidates = candidates.filter((c) => c !== winner);
      const proposal = known.get(lookKey(winner.look));
      if (proposal) {
        selected.push(proposal);
        names.add(proposal.name);
      } else {
        const pieces = this.pieces(winner.look);
        const name = lookName(
          OUTFIT_SLOTS.flatMap((slot) => pieces[slot] ?? []),
          names,
        );
        names.add(name);
        selected.push({ ...winner, name, reason: lookReason(pieces, this.pool), source: "local" });
      }
    }
    return selected;
  }

  // MARK: Styled looks

  /** Looks ready to show, named and explained on the device. */
  styledLooks(count: number, generator: RandomNumberGenerator): StyledLook[] {
    const names = new Set<string>();
    return this.looks(count, generator).map((scored) => {
      const pieces = this.pieces(scored.look);
      const items = OUTFIT_SLOTS.flatMap((slot) => {
        const item = pieces[slot];
        return item === undefined ? [] : [item];
      });
      const name = lookName(items, names);
      names.add(name);
      return {
        look: scored.look,
        name,
        reason: lookReason(pieces, this.pool),
        source: "local",
        score: scored.score,
      };
    });
  }

  /**
   * A look after you changed it by hand: same name, a reason that matches
   * what's there now, and a fresh score.
   */
  restyled(styled: StyledLook, look: Look): StyledLook {
    return {
      look,
      name: styled.name,
      reason: lookReason(this.pieces(look), this.pool),
      source: styled.source,
      score: this.score(look).total,
    };
  }
}

/** How many pieces one look would have to change to become the other. */
export function lookDifference(a: SlotPieces, b: SlotPieces): number {
  const left = new Set(lookItemIds(a));
  const right = new Set(lookItemIds(b));
  const onlyLeft = [...left].filter((id) => !right.has(id)).length;
  const onlyRight = [...right].filter((id) => !left.has(id)).length;
  return Math.max(onlyLeft, onlyRight);
}

/** The swap sheet's words for what got better. */
export function dimensionPhrase(dimension: RubricDimension, context: StyleContext): string {
  switch (dimension) {
    case "silhouette":
      return "Better proportions";
    case "personalFit":
      return "Kinder to your fit notes";
    case "freshness":
      return "Fresher pick";
    case "color":
      return "Better color balance";
    case "formality":
      return "Closer in formality";
    case "cohesion":
      return "Same mood as the rest";
    case "texture":
      return "Better texture mix";
    case "context":
      return wantsComfort(context) && context.weather === null
        ? "Easier on your feet"
        : "Better for the weather";
  }
}

/** A weighted draw that favors higher scores; `temperature` 0 always takes the best. */
function softmaxPick(
  options: readonly ScoredLook[],
  temperature: number,
  generator: RandomNumberGenerator,
): ScoredLook | undefined {
  // The first of equal bests, as Swift's `max(by:)` keeps it.
  let top: ScoredLook | undefined;
  for (const option of options) if (top === undefined || top.score < option.score) top = option;
  if (top === undefined) return undefined;
  if (!(temperature > 0)) return top;
  const best = top.score;
  const weights = options.map((option) => Math.exp((option.score - best) / temperature));
  let target = randomDouble(generator, 0, sum(weights));
  for (const [index, option] of options.entries()) {
    target -= weights[index] ?? 0;
    if (target < 0) return option;
  }
  return options.at(-1);
}

/** Stable sort, best score first. */
function byScoreDescending<T extends { readonly score: number }>(values: readonly T[]): T[] {
  return [...values].sort((a, b) => b.score - a.score);
}

/** Left-to-right float sum, the order Swift's `reduce(0, +)` adds in. */
function sum(values: readonly number[]): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}
