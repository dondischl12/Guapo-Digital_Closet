/**
 * A calendar date with no time or time zone, like Postgres `date`, written
 * "YYYY-MM-DD".
 *
 * "When did I last wear this?" is a question about days on your calendar,
 * not instants. Modelling it as a `Date` invites off-by-one bugs around
 * midnight and DST, and the database's `worn_on` is a plain date. Day math
 * uses Julian day numbers, so it is exact and time-zone free.
 *
 * The brand means only the helpers below can make one, so every value is a
 * real date in canonical form; because the year has four digits, plain
 * string comparison (`a < b`) is chronological.
 */
export type CalendarDay = string & { readonly [calendarDayBrand]: true };
declare const calendarDayBrand: unique symbol;

/** Milliseconds since 1970-01-01T00:00:00Z: an instant, as `Date.now()` returns it. */
export type EpochMs = number;

export interface CalendarDayParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** Fails (null) for impossible dates like February 30. */
export function makeCalendarDay(year: number, month: number, day: number): CalendarDay | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return format(year, month, day);
}

/**
 * Parses "YYYY-MM-DD" exactly as Swift's `CalendarDay(isoString:)`: three
 * dash-separated parts of 4, 2 and 2 characters that read as integers
 * (Swift's `Int(_:)` takes a leading "+", so this does too).
 */
export function parseCalendarDay(text: string): CalendarDay | null {
  const match = /^(\+?\d+)-(\+?\d+)-(\+?\d+)$/.exec(text);
  if (match === null) return null;
  const [, year = "", month = "", day = ""] = match;
  if (year.length !== 4 || month.length !== 2 || day.length !== 2) return null;
  return makeCalendarDay(Number(year), Number(month), Number(day));
}

export function calendarDayParts(day: CalendarDay): CalendarDayParts {
  return {
    year: Number.parseInt(day.slice(0, 4), 10),
    month: Number.parseInt(day.slice(5, 7), 10),
    day: Number.parseInt(day.slice(8, 10), 10),
  };
}

/** Whole days from `from` to `to` (negative if `to` is earlier). Swift's `days(until:)`. */
export function daysBetween(from: CalendarDay, to: CalendarDay): number {
  return julianDayOf(to) - julianDayOf(from);
}

export function addDays(day: CalendarDay, days: number): CalendarDay {
  return fromJulianDay(julianDayOf(day) + days);
}

export function compareCalendarDays(a: CalendarDay, b: CalendarDay): -1 | 0 | 1 {
  if (a === b) return 0;
  return julianDayOf(a) < julianDayOf(b) ? -1 : 1;
}

export function maxCalendarDay(a: CalendarDay, b: CalendarDay): CalendarDay {
  return compareCalendarDays(a, b) < 0 ? b : a;
}

// MARK: Time zones

/** The calendar day `instant` falls on in `timeZone` (an IANA name like "America/New_York"). */
export function calendarDayAt(instant: EpochMs, timeZone: string): CalendarDay {
  const parts = zonedParts(instant, timeZone);
  return fromJulianDay(julianDay(parts.year, parts.month, parts.day));
}

/** Today in `timeZone`. Pass `now` to pin it. */
export function todayIn(timeZone: string, now: EpochMs = Date.now()): CalendarDay {
  return calendarDayAt(now, timeZone);
}

/**
 * Midnight at the start of `day` in `timeZone`. Where midnight doesn't exist
 * (a DST jump at 00:00) it is the first instant after the gap, as
 * Foundation's `Calendar.date(from:)` answers.
 */
export function startOfDay(day: CalendarDay, timeZone: string): EpochMs {
  const { year, month, day: dayOfMonth } = calendarDayParts(day);
  return zonedInstant({ year, month, day: dayOfMonth, hour: 0, minute: 0, second: 0 }, timeZone);
}

/** The hour (0–23) on the wall clock in `timeZone` at `instant`. */
export function hourIn(instant: EpochMs, timeZone: string): number {
  return zonedParts(instant, timeZone).hour;
}

/** The zone the runtime runs in, for callers that want "here". */
export function localTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export interface ZonedParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let cached = formatters.get(timeZone);
  if (cached === undefined) {
    cached = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, cached);
  }
  return cached;
}

/** Wall-clock fields of `instant` in `timeZone`. */
export function zonedParts(instant: EpochMs, timeZone: string): ZonedParts {
  const fields = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const part of formatter(timeZone).formatToParts(new Date(instant))) {
    if (part.type in fields) {
      fields[part.type as keyof typeof fields] = Number.parseInt(part.value, 10);
    }
  }
  return fields;
}

/** The instant a wall-clock time names in `timeZone`; the earlier one when it repeats. */
function zonedInstant(parts: ZonedParts, timeZone: string): EpochMs {
  const local = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const dayMs = 86_400_000;
  const offsetBefore = offsetAt(local - dayMs, timeZone);
  const offsetAfter = offsetAt(local + dayMs, timeZone);
  const candidates = [local - offsetBefore, local - offsetAfter].filter((instant) =>
    sameWallClock(zonedParts(instant, timeZone), parts),
  );
  // In a gap, the offset from before the jump lands just after it.
  return candidates.length > 0 ? Math.min(...candidates) : local - offsetBefore;
}

/** Local time minus UTC, in milliseconds, at `instant`. */
function offsetAt(instant: EpochMs, timeZone: string): number {
  const wholeSecond = instant - (((instant % 1000) + 1000) % 1000);
  const p = zonedParts(wholeSecond, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - wholeSecond;
}

function sameWallClock(a: ZonedParts, b: ZonedParts): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute &&
    a.second === b.second
  );
}

// MARK: Julian day numbers (proleptic Gregorian)

// Single letters below are the published algorithms' own names, kept so the
// code can be checked against the papers line by line. Swift's integer
// division truncates toward zero; Math.trunc keeps that for negative inputs.

function julianDay(year: number, month: number, day: number): number {
  const a = Math.trunc((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.trunc((153 * m + 2) / 5) +
    365 * y +
    Math.trunc(y / 4) -
    Math.trunc(y / 100) +
    Math.trunc(y / 400) -
    32045
  );
}

function julianDayOf(day: CalendarDay): number {
  const parts = calendarDayParts(day);
  return julianDay(parts.year, parts.month, parts.day);
}

/** Richards' algorithm, inverse of `julianDay`. */
function fromJulianDay(jd: number): CalendarDay {
  const f = jd + 1401 + Math.trunc((Math.trunc((4 * jd + 274_277) / 146_097) * 3) / 4) - 38;
  const e = 4 * f + 3;
  const g = Math.trunc((e % 1461) / 4);
  const h = 5 * g + 2;
  const month = ((Math.trunc(h / 153) + 2) % 12) + 1;
  const day = Math.trunc((h % 153) / 5) + 1;
  const year = Math.trunc(e / 1461) - 4716 + Math.trunc((12 + 2 - month) / 12);
  return format(year, month, day);
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2: {
      const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
      return leap ? 29 : 28;
    }
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

function format(year: number, month: number, day: number): CalendarDay {
  const pad = (value: number, width: number) => String(value).padStart(width, "0");
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` as CalendarDay;
}
