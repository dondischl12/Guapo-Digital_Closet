import { beforeEach, describe, expect, it } from "vitest";
import { isAvailable, lookFilledSlots, lookItemIds, todayIn } from "../../core";
import type { Look, StyleRequest, StyleResponse } from "../../core";
import { ClosetStore } from "../../data/closetStore";
import { DemoBackend } from "../../data/demoBackend";
import { BackendError } from "../../data/errors";
import { FitProfileStore } from "../../data/fitProfileStore";
import { PhotoUrls } from "../../data/photoUrls";
import { WeatherService } from "../../data/weather";
import { addSlotLabel, TodayStore } from "./todayStore";

// Node has no Web Storage; the stores only need get, set, remove and keys.
class MemoryStorage {
  private readonly values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  clear() {
    this.values.clear();
  }
}

const USER = "11111111-1111-4111-8111-111111111111";
const ZONE = "America/New_York";

function hasBase(look: Look): boolean {
  return look.full_body !== undefined || (look.top !== undefined && look.bottom !== undefined);
}

async function until(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** A demo backend with no latency whose stylist can be made to fail. */
class TestBackend extends DemoBackend {
  styleFailure: Error | null = null;
  styleCalls = 0;

  override async style(request: StyleRequest, signal?: AbortSignal): Promise<StyleResponse> {
    this.styleCalls++;
    if (this.styleFailure) throw this.styleFailure;
    return super.style(request, signal);
  }
}

function setUp() {
  const backend = new TestBackend(new PhotoUrls(null), 0, ZONE);
  const closet = new ClosetStore(backend);
  const profile = new FitProfileStore(backend);
  const weather = new WeatherService(true);
  const today = new TodayStore(closet, backend, profile, weather, ZONE);
  return { backend, closet, profile, today };
}

async function started() {
  const parts = setUp();
  await parts.profile.activate(USER);
  await parts.closet.activate(USER);
  parts.today.activate(USER);
  await until(() => parts.today.getSnapshot().phase === "ready", "the first looks");
  return parts;
}

describe("TodayStore", () => {
  beforeEach(() => {
    Object.assign(globalThis, {
      localStorage: new MemoryStorage(),
      sessionStorage: new MemoryStorage(),
    });
  });

  it("offers shoes when they arrive after a first look without restyling", async () => {
    const { closet, profile, today, backend } = setUp();
    await profile.activate(USER);
    await closet.activate(USER);
    const items = closet.getSnapshot().items;
    const picks = ["top", "bottom", "shoes"].map((c) => {
      const piece = items.find((i) => i.category === c && isAvailable(i));
      if (!piece) throw new Error("Missing demo piece");
      return piece;
    });
    for (const item of items) await closet.delete(item);
    today.activate(USER);
    for (const piece of picks) {
      await closet.add(piece, null, new Blob(), new Blob());
      if (piece.category === "bottom")
        await until(() => today.getSnapshot().phase === "ready", "first look");
    }
    expect(today.addableSlots()).toContain("shoes");
    expect(backend.styleCalls).toBe(1);
  });

  it("styles three looks from the closet, each with a base, and remembers them", async () => {
    const { today, backend } = await started();
    const state = today.getSnapshot();
    expect(state.looks).toHaveLength(3);
    for (const styled of state.looks) {
      expect(hasBase(styled.look)).toBe(true);
      expect(styled.reason.trim()).not.toBe("");
    }
    expect(new Set(state.looks.map((s) => s.name)).size).toBe(3);
    expect(state.note).toBeNull();
    expect(backend.styleCalls).toBe(1);
    expect(localStorage.getItem(`guapo.today.v1.${USER}`)).toContain(state.looks[0]?.name);
  });

  it("falls back to looks built here when the day's limit is used up, and says why", async () => {
    const parts = setUp();
    parts.backend.styleFailure = new BackendError({
      kind: "edgeFunction",
      status: 429,
      code: "daily_limit",
      message: "You've used today's 30 styling requests. More in 5 hours.",
    });
    await parts.closet.activate(USER);
    parts.today.activate(USER);
    await until(() => parts.today.getSnapshot().phase === "ready", "fallback looks");
    const state = parts.today.getSnapshot();
    expect(state.looks.length).toBeGreaterThan(0);
    expect(state.looks.every((styled) => styled.source === "local")).toBe(true);
    expect(state.note).toBe(
      "You've used today's styling requests, so these were put together here instead.",
    );
  });

  it("replaces a piece that goes in the wash, keeping the rest of the look", async () => {
    const { today, closet } = await started();
    const before = today.current();
    if (!before) throw new Error("no look");
    const slot = lookFilledSlots(before.look).find((s) => s === "top" || s === "full_body");
    const washed = slot ? before.look[slot] : undefined;
    if (!slot || !washed) throw new Error("no top");

    await closet.setStatus("laundry", washed);
    await until(() => today.current()?.look[slot] !== washed, "the repair");

    const after = today.current();
    if (!after) throw new Error("look dropped");
    expect(lookItemIds(after.look)).not.toContain(washed);
    for (const other of lookFilledSlots(before.look)) {
      if (other !== slot) expect(after.look[other]).toBe(before.look[other]);
    }
    for (const id of lookItemIds(after.look)) {
      const item = closet.item(id);
      expect(item && isAvailable(item)).toBe(true);
    }
  });

  it("logs a wear once and keeps the worn look as a record", async () => {
    const { today, closet } = await started();
    const styled = today.current();
    if (!styled) throw new Error("no look");
    await today.wear();
    expect(today.wornToday()).toBe(true);
    const day = todayIn(ZONE);
    for (const id of lookItemIds(styled.look)) {
      expect(closet.getSnapshot().stats.get(id)?.lastWornOn).toBe(day);
    }
    // Washing a worn piece afterwards is expected: the record stays put.
    const first = lookItemIds(styled.look)[0];
    if (!first) throw new Error("empty look");
    await closet.setStatus("laundry", first);
    expect(today.current()?.look).toEqual(styled.look);
    expect(today.wornToday()).toBe(true);
  });

  it("swaps a piece by hand and restores today's looks after a reload", async () => {
    const first = await started();
    const look = first.today.current()?.look;
    if (!look) throw new Error("no look");
    const option = first.today.swapOptions("shoes")[0];
    if (option) first.today.swap("shoes", option.item);
    const shown = first.today.getSnapshot();

    // A reload: new stores, same storage.
    const second = setUp();
    await second.closet.activate(USER);
    second.today.activate(USER);
    const restored = second.today.getSnapshot();
    expect(restored.looks.map((s) => s.look)).toEqual(shown.looks.map((s) => s.look));
    expect(restored.phase).toBe("ready");
    expect(second.backend.styleCalls).toBe(0);
  });

  it("keeps restored looks while the closet is still loading", async () => {
    const first = await started();
    const shown = first.today.getSnapshot().looks.map((s) => s.look);

    const second = setUp();
    second.today.activate(USER); // before the closet has loaded anything
    expect(second.today.getSnapshot().looks.map((s) => s.look)).toEqual(shown);
    await second.closet.activate(USER);
    expect(second.today.getSnapshot().looks.map((s) => s.look)).toEqual(shown);
  });

  it("ignores yesterday's looks but keeps the Rediscover habit", async () => {
    const { today } = await started();
    today.toggleRediscover();
    await until(
      () => today.getSnapshot().phase === "ready" && today.getSnapshot().rediscover,
      "restyle",
    );
    const key = `guapo.today.v1.${USER}`;
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
    localStorage.setItem(key, JSON.stringify({ ...stored, day: "2001-01-01" }));

    const next = setUp();
    next.today.activate(USER);
    const state = next.today.getSnapshot();
    expect(state.looks).toHaveLength(0);
    expect(state.rediscover).toBe(true);
  });
});

describe("Adding a slot", () => {
  it("names what each add button adds", () => {
    expect(addSlotLabel("outerwear")).toBe("Add outerwear");
    expect(addSlotLabel("layer")).toBe("Add a layer");
    expect(addSlotLabel("accessory")).toBe("Add an accessory");
  });
});
