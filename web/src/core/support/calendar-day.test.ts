import { describe, expect, it } from "vitest";
import { BOSTON, day } from "../test-support";
import {
  addDays,
  calendarDayAt,
  calendarDayParts,
  compareCalendarDays,
  daysBetween,
  makeCalendarDay,
  maxCalendarDay,
  parseCalendarDay,
  startOfDay,
} from "./calendar-day";

describe("CalendarDay", () => {
  it("parses and prints ISO", () => {
    const parsed = parseCalendarDay("2026-03-09");
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(calendarDayParts(parsed)).toEqual({ year: 2026, month: 3, day: 9 });
    expect(parsed).toBe("2026-03-09");
  });

  it.each([
    "2026-02-30",
    "2026-13-01",
    "2026-1-01",
    "26-01-01",
    "2026-01-01T00:00",
    "",
    "abcd-ef-gh",
  ])("rejects invalid string %j", (text) => {
    expect(parseCalendarDay(text)).toBeNull();
  });

  it("knows leap years", () => {
    expect(makeCalendarDay(2028, 2, 29)).not.toBeNull();
    expect(makeCalendarDay(2026, 2, 29)).toBeNull();
    expect(makeCalendarDay(2000, 2, 29)).not.toBeNull();
    expect(makeCalendarDay(2100, 2, 29)).toBeNull();
  });

  it("day math round-trips across months, years and leap days", () => {
    const start = day("2027-12-30");
    expect(addDays(start, 2)).toBe("2028-01-01");
    expect(addDays(start, 61)).toBe("2028-02-29");
    expect(addDays(start, -365)).toBe("2026-12-30");
    for (let offset = -1500; offset <= 1500; offset += 37) {
      expect(daysBetween(start, addDays(start, offset))).toBe(offset);
    }
  });

  it("DST does not shift days", () => {
    // US DST starts 2026-03-08; a naive 86400-second subtraction would be off by an hour.
    expect(daysBetween(day("2026-03-07"), day("2026-03-09"))).toBe(2);
  });

  it("date conversion uses the calendar's time zone", () => {
    // 2026-12-08 02:00 UTC is still Dec 7 in Boston.
    expect(calendarDayAt(Date.parse("2026-12-08T02:00:00Z"), BOSTON)).toBe("2026-12-07");
    expect(startOfDay(day("2026-12-07"), BOSTON)).toBe(Date.parse("2026-12-07T05:00:00Z"));
  });

  it("codes as a plain date string", () => {
    const parsed = day("2026-12-07");
    const text = JSON.stringify([parsed]);
    expect(text).toBe('["2026-12-07"]');
    const decoded = (JSON.parse(text) as string[]).map(parseCalendarDay);
    expect(decoded).toEqual([parsed]);
  });

  it("orders chronologically", () => {
    const a = day("2026-01-31");
    const b = day("2026-02-01");
    expect(a < b).toBe(true);
    expect(compareCalendarDays(a, b)).toBe(-1);
    expect(maxCalendarDay(a, b)).toBe(b);
  });

  // Beyond the Swift suite: the port's own edges.

  it("reads a leading plus sign the way Swift's Int(_:) does", () => {
    expect(parseCalendarDay("+026-01-01")).toBe("0026-01-01");
  });

  it("starts the day after a midnight DST gap", () => {
    // Chile springs forward at 00:00 on 2026-09-06: midnight doesn't exist, 01:00 is the start.
    const start = startOfDay(day("2026-09-06"), "America/Santiago");
    expect(new Date(start).toISOString()).toBe("2026-09-06T04:00:00.000Z");
    expect(calendarDayAt(start, "America/Santiago")).toBe("2026-09-06");
  });
});
