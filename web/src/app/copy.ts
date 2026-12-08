import { categoryLabel, daysBetween, idleDays, STALE_AFTER_DAYS, vibeLabel } from "../core";
import type { CalendarDay, Item, Relaxation, StyleReadAs, WearStats } from "../core";
import { BackendError } from "../data/errors";

// Small pieces of generated copy, kept in one place so the voice stays
// consistent: plain, a little warm, never cute. A port of the iOS app's Copy.

export function capitalizedFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function wearCount(count: number): string {
  switch (count) {
    case 0:
      return "Never worn";
    case 1:
      return "Worn once";
    case 2:
      return "Worn twice";
    default:
      return `Worn ${count} times`;
  }
}

export function lastWorn(stats: WearStats | undefined, today: CalendarDay): string | null {
  const last = stats?.lastWornOn;
  if (!last) return null;
  const days = daysBetween(last, today);
  if (days < 1) return "Worn today";
  if (days === 1) return "Worn yesterday";
  return `Last worn ${days} days ago`;
}

/** The one line under a Wardrobe card: the stale story if there is one, else the count. */
export function cardSubtitle(
  item: Item,
  stats: WearStats | undefined,
  today: CalendarDay,
  timeZone: string,
): string {
  if (item.status === "laundry") return "In the wash";
  if (item.status === "stored") return "Stored";
  const idle = idleDays(item, stats, today, timeZone);
  if (idle >= STALE_AFTER_DAYS) {
    return stats?.lastWornOn ? `Not worn in ${idle} days` : `${idle} days, never worn`;
  }
  return wearCount(stats?.wearCount ?? 0);
}

/** "Coat · not worn in 41 days" */
export function staleTag(item: Item, idle: number, everWorn: boolean): string {
  const noun = capitalizedFirst(item.subcategory ?? categoryLabel(item.category));
  return everWorn ? `${noun} · not worn in ${idle} days` : `${noun} · never worn yet`;
}

/** A look's name as the editorial title draws it: the last word in italics. */
export function titleParts(name: string): { lead: string; emphasis: string } {
  const trimmedName = name.trim();
  const space = trimmedName.lastIndexOf(" ");
  if (space < 0) return { lead: "", emphasis: trimmedName };
  return { lead: trimmedName.slice(0, space + 1), emphasis: trimmedName.slice(space + 1) };
}

// MARK: Stylist

export function formalityWord(level: number): string {
  if (level <= 1) return "very casual";
  if (level === 2) return "casual";
  if (level === 3) return "smart casual";
  if (level === 4) return "dressy";
  return "formal";
}

/** "Read as smart casual to dressy · minimal, classic" */
export function readAsLine(readAs: StyleReadAs): string | null {
  const parts: string[] = [];
  if (readAs.formality) {
    const low = formalityWord(readAs.formality.min);
    const high = formalityWord(readAs.formality.max);
    parts.push(low === high ? low : `${low} to ${high}`);
  }
  if (readAs.vibes.length > 0) {
    parts.push(
      readAs.vibes
        .slice(0, 3)
        .map((vibe) => vibeLabel(vibe).toLowerCase())
        .join(", "),
    );
  }
  return parts.length === 0 ? null : `Read as ${parts.join(" · ")}`;
}

export const INSPO_INTRO =
  "A look from Pinterest, a friend, the street. The stylist finds the closest outfit you own " +
  "and names what's missing. The photo isn't kept.";

export const MIRROR_CHECK_INTRO =
  "Snap a fit pic and get an honest read on proportion, color and fit, measured against " +
  "these notes. The photo isn't kept.";

export const STYLIST_MISSED_NOTE =
  "The stylist's picks didn't fit today, so these were put together here instead.";

/** Why the looks on screen were put together on the device instead of by the stylist. */
export function fallbackNote(error: unknown): string {
  if (error instanceof TypeError) return "You're offline, so these were put together here instead.";
  if (error instanceof BackendError) {
    const failure = error.failure;
    if (failure.kind === "offline") {
      return "You're offline, so these were put together here instead.";
    }
    if (failure.kind === "rateLimited") {
      return "The stylist needs a breather, so these were put together here instead.";
    }
    if (failure.kind === "edgeFunction") {
      if (failure.code === "daily_limit" || failure.code === "daily_limit_everyone") {
        return "You've used today's styling requests, so these were put together here instead.";
      }
      if (failure.code === "rate_limited") {
        return "The stylist needs a breather, so these were put together here instead.";
      }
    }
  }
  return "The stylist didn't answer, so these were put together here instead.";
}

/** When nothing in the closet quite met the day's rules. */
export function relaxedNote(relaxed: ReadonlySet<Relaxation>): string | null {
  if (relaxed.has("formality")) {
    return "Nothing in your closet sits at that dress code, so these get as close as they can.";
  }
  if (relaxed.has("weather")) {
    return "Your closet is short on pieces for this weather, so these stretch it.";
  }
  return null;
}
