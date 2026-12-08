import type { Item } from "../models/item";
import { isAvailable } from "../models/item";
import type { WearStats, WearStatsById } from "../models/records";
import {
  calendarDayAt,
  daysBetween,
  makeCalendarDay,
  calendarDayParts,
} from "../support/calendar-day";
import type { CalendarDay } from "../support/calendar-day";

// "How long has this been waiting its turn?", the input that breaks the
// same-5-outfits rotation.

/** Pieces idle this long get the terracotta dot and count for Rediscover. */
export const STALE_AFTER_DAYS = 30;

/**
 * Days since the item was last worn; never-worn items count from the day
 * they were added (in `timeZone`).
 */
export function idleDays(
  item: Item,
  stats: WearStats | undefined,
  today: CalendarDay,
  timeZone: string,
): number {
  const since = stats?.lastWornOn ?? calendarDayAt(item.createdAt, timeZone);
  return Math.max(0, daysBetween(since, today));
}

export function isStale(
  item: Item,
  stats: WearStats | undefined,
  today: CalendarDay,
  timeZone: string,
): boolean {
  return idleDays(item, stats, today, timeZone) >= STALE_AFTER_DAYS;
}

/** The three numbers at the top of the Wardrobe screen. */
export interface ClosetSummary {
  readonly pieceCount: number;
  /** Distinct pieces worn since the first of this month. */
  readonly wornThisMonth: number;
  /** Available pieces idle for `STALE_AFTER_DAYS` or more. */
  readonly waitingTheirTurn: number;
  readonly inTheWash: number;
}

export function closetSummary(
  items: readonly Item[],
  stats: WearStatsById,
  today: CalendarDay,
  timeZone: string,
): ClosetSummary {
  const { year, month } = calendarDayParts(today);
  const monthStart = makeCalendarDay(year, month, 1) ?? today;
  return {
    pieceCount: items.length,
    wornThisMonth: items.filter((item) => {
      const last = stats.get(item.id)?.lastWornOn ?? null;
      return last !== null && last >= monthStart && last <= today;
    }).length,
    waitingTheirTurn: items.filter(
      (item) => isAvailable(item) && isStale(item, stats.get(item.id), today, timeZone),
    ).length,
    inTheWash: items.filter((item) => item.status === "laundry").length,
  };
}
