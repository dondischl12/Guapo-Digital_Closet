import Foundation
import Testing
@testable import GuapoCore

@Suite("CalendarDay")
struct CalendarDayTests {
    @Test func parsesAndPrintsISO() throws {
        let day = try #require(CalendarDay(isoString: "2026-03-09"))
        #expect(day.year == 2026 && day.month == 3 && day.day == 9)
        #expect(day.isoString == "2026-03-09")
    }

    @Test(arguments: ["2026-02-30", "2026-13-01", "2026-1-01", "26-01-01", "2026-01-01T00:00", "", "abcd-ef-gh"])
    func rejectsInvalidStrings(_ text: String) {
        #expect(CalendarDay(isoString: text) == nil)
    }

    @Test func knowsLeapYears() {
        #expect(CalendarDay(year: 2028, month: 2, day: 29) != nil)
        #expect(CalendarDay(year: 2026, month: 2, day: 29) == nil)
        #expect(CalendarDay(year: 2000, month: 2, day: 29) != nil)
        #expect(CalendarDay(year: 2100, month: 2, day: 29) == nil)
    }

    @Test func dayMathRoundTripsAcrossMonthsYearsAndLeapDays() throws {
        let start = try #require(CalendarDay(year: 2027, month: 12, day: 30))
        #expect(start.adding(days: 2).isoString == "2028-01-01")
        #expect(start.adding(days: 61).isoString == "2028-02-29")
        #expect(start.adding(days: -365).isoString == "2026-12-30")
        for offset in stride(from: -1500, through: 1500, by: 37) {
            #expect(start.days(until: start.adding(days: offset)) == offset)
        }
    }

    @Test func dstDoesNotShiftDays() throws {
        // US DST starts 2026-03-08; a naive 86400-second subtraction would be off by an hour.
        let before = try #require(CalendarDay(year: 2026, month: 3, day: 7))
        let after = try #require(CalendarDay(year: 2026, month: 3, day: 9))
        #expect(before.days(until: after) == 2)
    }

    @Test func dateConversionUsesTheCalendarsTimeZone() throws {
        // 2026-12-08 02:00 UTC is still Dec 7 in Boston.
        let instant = try #require(ISO8601DateFormatter().date(from: "2026-12-08T02:00:00Z"))
        #expect(CalendarDay(instant, calendar: boston).isoString == "2026-12-07")
        #expect(CalendarDay(year: 2026, month: 12, day: 7)?.startDate(in: boston) ==
            ISO8601DateFormatter().date(from: "2026-12-07T05:00:00Z"))
    }

    @Test func codesAsPlainDateString() throws {
        let day = try #require(CalendarDay(isoString: "2026-12-07"))
        let data = try JSONEncoder().encode([day])
        #expect(String(bytes: data, encoding: .utf8) == #"["2026-12-07"]"#)
        #expect(try JSONDecoder().decode([CalendarDay].self, from: data) == [day])
    }

    @Test func ordersChronologically() throws {
        let a = try #require(CalendarDay(isoString: "2026-01-31"))
        let b = try #require(CalendarDay(isoString: "2026-02-01"))
        #expect(a < b)
        #expect(max(a, b) == b)
    }
}
