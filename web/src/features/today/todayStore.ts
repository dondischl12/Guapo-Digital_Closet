import { z } from "zod";
import {
  callsForChange,
  CandidatePool,
  categorySlot,
  cleanRequest,
  decodeLook,
  decodeStyledLook,
  encodeLook,
  encodeStyledLook,
  isAvailable,
  isLookEmpty,
  LocalStylist,
  LookBuilder,
  lookFilledSlots,
  lookItemIds,
  lookPruned,
  looksEqual,
  lookSetting,
  looksFromStyleResponse,
  makeStyleContext,
  makeStyleRequest,
  OCCASIONS,
  SeededGenerator,
  slotNoun,
  todayIn,
  weatherWire,
} from "../../core";
import type {
  CalendarDay,
  Item,
  Look,
  Occasion,
  OutfitSlot,
  Relaxation,
  StyleContext,
  StyledLook,
  SwapOption,
  WeatherBrief,
} from "../../core";
import type { ClosetBackend } from "../../data/backend";
import type { ClosetStore } from "../../data/closetStore";
import { isCancellation } from "../../data/errors";
import type { FitProfileStore } from "../../data/fitProfileStore";
import { Store } from "../../data/store";
import type { WeatherService } from "../../data/weather";
import { fallbackNote, readAsLine, staleTag, STYLIST_MISSED_NOTE } from "../../app/copy";

export type TodayPhase = "idle" | "styling" | "ready";

export interface TodayState {
  /** What you asked for. */
  readonly occasion: Occasion;
  /** A dress code or vibe in your words: "cocktail", "old money but not try-hard". */
  readonly request: string | null;
  readonly comfort: boolean;
  readonly rediscover: boolean;
  /** "Build around this": every look includes it. */
  readonly pinned: string | null;
  /** What came back, and the one on screen. */
  readonly looks: readonly StyledLook[];
  readonly selection: number;
  readonly phase: TodayPhase;
  /** How the stylist understood your words, for the line under the look. */
  readonly readAs: string | null;
  /** Why these looks were put together here, when they were. */
  readonly note: string | null;
  /** The forecast the looks were built for, to notice when it turns. */
  readonly builtFor: WeatherBrief | null;
  readonly relaxed: ReadonlySet<Relaxation>;
  readonly day: CalendarDay;
  /** The look you logged today, if any. */
  readonly worn: Look | null;
  readonly isLogging: boolean;
  readonly nudgeDismissed: boolean;
}

/** The stage label for the piece that has waited longest. */
export interface StageTag {
  readonly text: string;
  readonly slot: OutfitSlot;
}

const DAY_CHOICES = {
  occasion: "everyday",
  request: null,
  comfort: false,
  pinned: null,
  readAs: null,
  note: null,
  builtFor: null,
  relaxed: new Set<Relaxation>(),
  nudgeDismissed: false,
} as const satisfies Partial<TodayState>;

function initialState(day: CalendarDay): TodayState {
  return {
    ...DAY_CHOICES,
    rediscover: false,
    looks: [],
    selection: 0,
    phase: "idle",
    day,
    worn: null,
    isLogging: false,
  };
}

/** A look needs a top and bottoms, or a full-body piece. */
function hasBase(look: Look): boolean {
  return look.full_body !== undefined || (look.top !== undefined && look.bottom !== undefined);
}

const storedSchema = z.object({
  day: z.string(),
  looks: z.array(z.unknown()),
  selection: z.number().int(),
  worn: z.unknown().nullable(),
  occasion: z.enum(OCCASIONS),
  request: z.string().nullable(),
  comfort: z.boolean(),
  rediscover: z.boolean(),
  pinned: z.string().nullable(),
  readAs: z.string().nullable(),
  note: z.string().nullable(),
  builtFor: z
    .object({
      lowC: z.number(),
      highC: z.number(),
      wet: z.boolean(),
      windy: z.boolean(),
      wetFrom: z.number().nullable(),
      summary: z.string(),
    })
    .nullable(),
  nudgeDismissed: z.boolean(),
});

function storageKey(userId: string): string {
  return `guapo.today.v1.${userId.toLowerCase()}`;
}

/**
 * Today: three looks for the day you described, from the stylist model. A
 * port of the iOS app's TodayModel.
 *
 * The site narrows the closet first (clean, weather-appropriate, inside the
 * occasion's formality), the model picks and explains outfits from what's
 * left, and the site checks and reranks its answer. Offline, over today's
 * limit, or when the model can't answer, the on-device stylist builds the
 * looks instead and the screen says so. Today's looks and choices are
 * remembered until tomorrow.
 */
/** The button that adds a missing slot to the look. */
export function addSlotLabel(slot: OutfitSlot): string {
  switch (slot) {
    case "outerwear":
      return "Add outerwear";
    case "layer":
      return "Add a layer";
    case "accessory":
      return "Add an accessory";
    default:
      return `Add ${slotNoun(slot)}`;
  }
}

export class TodayStore extends Store<TodayState> {
  private userId: string | null = null;
  private styling: AbortController | null = null;
  private readonly generator = new SeededGenerator(
    Math.floor(Math.random() * Number.MAX_SAFE_INTEGER),
  );
  private seenItems: unknown = null;
  private seenStats: unknown = null;
  private poolCache: { key: string; inputs: readonly unknown[]; pool: CandidatePool } | null = null;

  constructor(
    private readonly closet: ClosetStore,
    private readonly backend: ClosetBackend,
    private readonly profile: FitProfileStore,
    private readonly weather: WeatherService,
    private readonly timeZone: string,
  ) {
    super(initialState(todayIn(timeZone)));
    // Keeps the looks valid as the closet changes (see closetDidChange).
    closet.subscribe(() => {
      const { items, stats } = closet.getSnapshot();
      if (items === this.seenItems && stats === this.seenStats) return;
      this.seenItems = items;
      this.seenStats = stats;
      this.closetDidChange();
    });
  }

  // MARK: Derived

  context(state: TodayState = this.state): StyleContext {
    return makeStyleContext({
      occasion: state.occasion,
      request: state.request,
      comfort: state.comfort,
      rediscover: state.rediscover,
      pinned: state.pinned,
      weather: this.weather.brief(),
    });
  }

  /** The closet narrowed for today. A pass over the closet, so it's cached per input. */
  pool(context: StyleContext = this.context()): CandidatePool {
    const { items, stats } = this.closet.getSnapshot();
    const profile = this.profile.profile;
    const key = JSON.stringify(context) + this.state.day;
    const inputs = [items, stats, profile];
    const cached = this.poolCache;
    if (cached?.key === key && cached.inputs.every((input, i) => input === inputs[i])) {
      return cached.pool;
    }
    const pool = new CandidatePool({
      items,
      stats,
      today: this.state.day,
      context,
      profile,
      timeZone: this.timeZone,
    });
    this.poolCache = { key, inputs, pool };
    return pool;
  }

  current(state: TodayState = this.state): StyledLook | undefined {
    return state.looks[state.selection];
  }

  /** A look's pieces by slot, skipping anything deleted since. */
  pieces(look: Look): Partial<Record<OutfitSlot, Item>> {
    const result: Partial<Record<OutfitSlot, Item>> = {};
    for (const slot of lookFilledSlots(look)) {
      const id = look[slot];
      const item = id === undefined ? undefined : this.closet.item(id);
      if (item) result[slot] = item;
    }
    return result;
  }

  wornToday(state: TodayState = this.state): boolean {
    const current = this.current(state);
    return state.worn !== null && current !== undefined && looksEqual(current.look, state.worn);
  }

  canBuildLook(): boolean {
    return this.pool().canMakeLook;
  }

  pinnedItem(state: TodayState = this.state): Item | undefined {
    return state.pinned === null ? undefined : this.closet.item(state.pinned);
  }

  lookBuilder(): LookBuilder {
    const { items, stats } = this.closet.getSnapshot();
    return new LookBuilder(items, stats, this.state.day, this.timeZone);
  }

  /** The stage label for the piece in `look` that has waited longest, if it's stale. */
  tag(look: Look): StageTag | null {
    const narrative = this.lookBuilder().narrative(look);
    const piece = narrative.longestWaiting;
    if (!piece) return null;
    const everWorn = Boolean(this.closet.getSnapshot().stats.get(piece.id)?.lastWornOn);
    return {
      text: staleTag(piece, narrative.longestWaitingDays, everWorn),
      // A sweater worn as a layer is pinned in the layer slot, not the top's.
      slot:
        lookFilledSlots(look).find((slot) => look[slot] === piece.id) ??
        categorySlot(piece.category),
    };
  }

  /** When the forecast turned colder or wetter since the looks were built: the layer to add. */
  weatherNudge(state: TodayState = this.state): Item | undefined {
    const built = state.builtFor;
    const now = this.weather.brief();
    const look = this.current(state)?.look;
    if (state.nudgeDismissed || this.wornToday(state) || !built || !now || !look) return undefined;
    if (!callsForChange(now, built)) return undefined;
    return new LocalStylist(this.pool()).layer(look);
  }

  /** Ranked replacements for one slot, the rest of the look held in place. */
  swapOptions(slot: OutfitSlot): SwapOption[] {
    const look = this.current()?.look;
    return look ? new LocalStylist(this.pool()).swapOptions(slot, look) : [];
  }

  /** Every clean piece for the slot, including ones today's filters left out: your call wins. */
  allOptions(slot: OutfitSlot): Item[] {
    const look = this.current()?.look;
    return look ? this.lookBuilder().swapOptions(slot, look) : [];
  }

  /** Slots the current look could add: outerwear, a layer or an accessory, when the closet has one. */
  addableSlots(): OutfitSlot[] {
    const look = this.current()?.look;
    if (!look) return [];
    const pool = this.pool();
    return (["shoes", "outerwear", "layer", "accessory"] as const).filter(
      (slot) => look[slot] === undefined && pool.candidates(slot).length > 0,
    );
  }

  // MARK: Lifecycle

  activate(userId: string): void {
    if (this.userId === userId) return;
    this.userId = userId;
    this.setState(initialState(todayIn(this.timeZone)));
    this.restore();
    this.closetDidChange();
  }

  reset(): void {
    this.styling?.abort();
    this.styling = null;
    if (this.userId) localStorage.removeItem(storageKey(this.userId));
    this.userId = null;
    this.poolCache = null;
    this.setState(initialState(todayIn(this.timeZone)));
  }

  /** Call when the page comes back into view: a new day gets new looks. */
  checkForNewDay(): void {
    const now = todayIn(this.timeZone);
    if (now === this.state.day || !this.userId) return;
    this.styling?.abort();
    this.setState((s) => ({
      ...s,
      ...DAY_CHOICES,
      relaxed: new Set(),
      day: now,
      looks: [],
      selection: 0,
      worn: null,
      phase: "idle",
    }));
    this.closetDidChange();
  }

  /**
   * Styles the day once pieces arrive, and keeps the looks valid as the
   * closet changes: a piece that goes in the wash or is deleted is replaced
   * in kind here, so the rest of a look stays put and the stylist isn't
   * asked again for a small change.
   */
  closetDidChange(): void {
    if (!this.userId) return;
    // Nothing to judge the looks against until the closet has loaded once:
    // repairing against an empty list would throw today's looks away.
    const closet = this.closet.getSnapshot();
    if (closet.items.length === 0 && closet.phase.kind !== "loaded") return;
    const pinned = this.state.pinned;
    if (pinned !== null) {
      const item = this.closet.item(pinned);
      if (!item || !isAvailable(item)) this.setState((s) => ({ ...s, pinned: null }));
    }
    if (this.state.looks.length === 0) {
      if (this.state.phase !== "styling" && this.canBuildLook()) this.restyle();
      return;
    }
    const { looks: repaired, worn } = this.repairedLooks();
    if (repaired.length === 0) {
      this.setState((s) => ({ ...s, looks: [], worn }));
      if (this.canBuildLook()) this.restyle();
    } else if (!sameLooks(repaired, this.state.looks) || worn !== this.state.worn) {
      this.setState((s) => ({
        ...s,
        looks: repaired,
        worn,
        selection: Math.min(s.selection, repaired.length - 1),
      }));
    }
    this.save();
  }

  private repairedLooks(): { looks: StyledLook[]; worn: Look | null } {
    const stylist = new LocalStylist(this.pool());
    const { items } = this.closet.getSnapshot();
    const existing = new Set(items.map((item) => item.id));
    const available = new Set(items.filter(isAvailable).map((item) => item.id));
    let worn = this.state.worn;
    const repaired: StyledLook[] = [];
    for (const styled of this.state.looks) {
      if (worn !== null && looksEqual(styled.look, worn)) {
        // Once worn, a look is a record: washing those pieces is expected
        // afterwards, and only deleted pieces drop out.
        const kept = lookPruned(styled.look, existing);
        const changed = !looksEqual(kept, styled.look);
        if (changed) worn = kept;
        if (hasBase(kept)) repaired.push(changed ? stylist.restyled(styled, kept) : styled);
        continue;
      }
      let next = lookPruned(styled.look, available);
      if (looksEqual(next, styled.look)) {
        repaired.push(styled);
        continue;
      }
      for (const slot of lookFilledSlots(styled.look)) {
        if (next[slot] !== undefined) continue;
        next = lookSetting(next, stylist.swapOptions(slot, next)[0]?.item.id ?? null, slot);
      }
      if (hasBase(next)) repaired.push(stylist.restyled(styled, next));
    }
    return { looks: repaired, worn };
  }

  // MARK: Intents

  select(index: number): void {
    if (index === this.state.selection || index < 0 || index >= this.state.looks.length) return;
    this.setState((s) => ({ ...s, selection: index }));
    this.save();
  }

  setOccasion(occasion: Occasion): void {
    if (occasion === this.state.occasion) return;
    this.setState((s) => ({ ...s, occasion }));
    this.restyle();
  }

  /** Your own words; empty clears them. */
  setRequest(text: string): void {
    const cleaned = cleanRequest(text);
    if (cleaned === this.state.request) return;
    this.setState((s) => ({ ...s, request: cleaned }));
    this.restyle();
  }

  toggleComfort(): void {
    this.setState((s) => ({ ...s, comfort: !s.comfort }));
    this.restyle();
  }

  toggleRediscover(): void {
    this.setState((s) => ({ ...s, rediscover: !s.rediscover }));
    this.restyle();
  }

  /** "Build a look around this": styles the day around one piece. */
  pin(item: Item): void {
    this.setState((s) => ({ ...s, pinned: item.id }));
    this.restyle();
  }

  unpin(): void {
    if (this.state.pinned === null) return;
    this.setState((s) => ({ ...s, pinned: null }));
    this.restyle();
  }

  /** Three more looks for the same day. */
  shuffle(): void {
    this.restyle(this.state.looks.map((p) => p.look));
  }

  /** Swap sheet result. Null removes an optional piece (layer, accessory). */
  swap(slot: OutfitSlot, item: Item | null): void {
    const styled = this.current();
    if (!styled) return;
    const next = new LocalStylist(this.pool()).restyled(
      styled,
      lookSetting(styled.look, item?.id ?? null, slot),
    );
    this.setState((s) => ({
      ...s,
      looks: s.looks.map((look, index) => (index === s.selection ? next : look)),
    }));
    this.save();
  }

  /** Adds the layer the weather turn calls for. */
  applyWeatherNudge(): void {
    const layer = this.weatherNudge();
    if (!layer) return;
    this.swap("outerwear", layer);
    this.setState((s) => ({ ...s, builtFor: this.weather.brief() }));
    this.save();
  }

  dismissWeatherNudge(): void {
    this.setState((s) => ({ ...s, nudgeDismissed: true }));
    this.save();
  }

  /** An inspo match you chose to wear: it goes first. */
  adopt(styled: StyledLook): void {
    this.styling?.abort();
    this.setState((s) => ({
      ...s,
      looks: [styled, ...s.looks.filter((l) => !looksEqual(l.look, styled.look))].slice(0, 4),
      selection: 0,
      phase: "ready",
    }));
    this.save();
  }

  async wear(): Promise<void> {
    const styled = this.current();
    if (!styled || isLookEmpty(styled.look) || this.state.isLogging) return;
    this.setState((s) => ({ ...s, isLogging: true }));
    try {
      const brief = this.state.builtFor ?? this.weather.brief();
      await this.closet.logWear(lookItemIds(styled.look), this.state.day, {
        occasion: this.state.occasion,
        name: styled.name,
        reason: styled.reason,
        generated: true,
        weather: brief ? weatherWire(brief) : null,
      });
      // Swapped or restyled while it saved: what's on screen now wasn't logged.
      const now = this.current();
      if (!now || !looksEqual(now.look, styled.look)) return;
      this.setState((s) => ({ ...s, worn: styled.look }));
      this.save();
    } finally {
      this.setState((s) => ({ ...s, isLogging: false }));
    }
  }

  // MARK: Styling

  /** Asks again with the current choices, cancelling a request in flight. */
  restyle(previous: readonly Look[] = []): void {
    this.styling?.abort();
    const controller = new AbortController();
    this.styling = controller;
    void this.style(controller, previous);
  }

  private async style(controller: AbortController, previous: readonly Look[]): Promise<void> {
    const userId = this.userId;
    if (!userId) return;
    const { signal } = controller;
    // Read through a function: TypeScript would keep `signal.aborted` narrowed across awaits.
    const cancelled = () => signal.aborted;
    this.setState((s) => ({ ...s, phase: "styling" }));
    await this.weather.prepare();
    if (cancelled()) return;

    const pool = this.pool();
    if (!pool.canMakeLook) {
      this.finish(controller, [], pool, null, null);
      return;
    }
    const stylist = new LocalStylist(pool);
    const request = makeStyleRequest({
      mode: "outfits",
      count: 3,
      pool,
      profile: this.profile.profile,
    });
    let styled: StyledLook[] = [];
    let readAs: string | null = null;
    let note: string | null = null;
    try {
      const response = await this.backend.style(request, signal);
      styled = looksFromStyleResponse(request, response, stylist);
      if (pool.context.request !== null && response.readAs) readAs = readAsLine(response.readAs);
      if (styled.length === 0) note = STYLIST_MISSED_NOTE;
    } catch (error) {
      if (cancelled() || isCancellation(error)) return;
      console.warn("Stylist unavailable; styling on this device instead.", error);
      note = fallbackNote(error);
    }
    if (cancelled() || this.userId !== userId) return;
    styled = stylist.recommendations(styled, previous, this.generator);
    this.finish(controller, styled, pool, readAs, note);
  }

  private finish(
    controller: AbortController,
    looks: StyledLook[],
    pool: CandidatePool,
    readAs: string | null,
    note: string | null,
  ): void {
    if (this.styling === controller) this.styling = null;
    this.setState((s) => ({
      ...s,
      looks,
      selection: 0,
      readAs,
      note,
      relaxed: pool.relaxed,
      builtFor: pool.context.weather,
      nudgeDismissed: false,
      phase: "ready",
    }));
    this.save();
  }

  // MARK: Persistence

  private save(): void {
    if (!this.userId) return;
    const s = this.state;
    const stored: z.input<typeof storedSchema> = {
      day: s.day,
      looks: s.looks.map(encodeStyledLook),
      selection: s.selection,
      worn: s.worn === null ? null : encodeLook(s.worn),
      occasion: s.occasion,
      request: s.request,
      comfort: s.comfort,
      rediscover: s.rediscover,
      pinned: s.pinned,
      readAs: s.readAs,
      note: s.note,
      builtFor: s.builtFor,
      nudgeDismissed: s.nudgeDismissed,
    };
    try {
      localStorage.setItem(storageKey(this.userId), JSON.stringify(stored));
    } catch {
      // Storage full or private mode: today's looks just won't survive a reload.
    }
  }

  private restore(): void {
    if (!this.userId) return;
    try {
      const raw = localStorage.getItem(storageKey(this.userId));
      if (raw === null) return;
      const stored = storedSchema.parse(JSON.parse(raw));
      // Yesterday's looks and plans are gone; the Rediscover habit carries over.
      this.setState((s) => ({ ...s, rediscover: stored.rediscover }));
      if (stored.day !== this.state.day) return;
      const looks = stored.looks.map(decodeStyledLook);
      this.setState((s) => ({
        ...s,
        looks,
        selection: Math.min(Math.max(0, stored.selection), Math.max(0, looks.length - 1)),
        worn: stored.worn === null || stored.worn === undefined ? null : decodeLook(stored.worn),
        occasion: stored.occasion,
        request: stored.request,
        comfort: stored.comfort,
        pinned: stored.pinned,
        readAs: stored.readAs,
        note: stored.note,
        builtFor: stored.builtFor,
        nudgeDismissed: stored.nudgeDismissed,
        phase: looks.length > 0 ? "ready" : "idle",
      }));
    } catch {
      // A saved day from an older build, or corrupt: start the day fresh.
    }
  }
}

function sameLooks(a: readonly StyledLook[], b: readonly StyledLook[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((look, i) => {
    const other = b[i];
    return (
      other !== undefined &&
      looksEqual(look.look, other.look) &&
      look.name === other.name &&
      look.reason === other.reason
    );
  });
}
