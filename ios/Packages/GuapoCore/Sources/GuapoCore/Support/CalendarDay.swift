import Foundation

/// A calendar date with no time or time zone, like Postgres `date`.
///
/// "When did I last wear this?" is a question about days on your calendar,
/// not instants. Modelling it as `Date` invites off-by-one bugs around
/// midnight and DST, and the database's `worn_on` is a plain date. Day math
/// uses Julian day numbers, so it is exact and time-zone free.
public struct CalendarDay: Hashable, Comparable, Sendable, CustomStringConvertible {
    public let year: Int
    public let month: Int
    public let day: Int

    /// Fails for impossible dates like February 30.
    public init?(year: Int, month: Int, day: Int) {
        guard (1...12).contains(month), day >= 1, day <= Self.daysInMonth(year: year, month: month) else {
            return nil
        }
        self.year = year
        self.month = month
        self.day = day
    }

    /// The calendar day `date` falls on in `calendar`'s time zone.
    public init(_ date: Date, calendar: Calendar = .current) {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        // Swift note: `!` force-unwraps an Optional. Safe here because
        // dateComponents always returns these three fields for a Gregorian-like calendar.
        self.init(julianDay: Self.julianDay(year: parts.year!, month: parts.month!, day: parts.day!))
    }

    /// Parses "yyyy-MM-dd".
    public init?(isoString: String) {
        let parts = isoString.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2])
        else { return nil }
        self.init(year: year, month: month, day: day)
    }

    public static func today(calendar: Calendar = .current, now: Date = .now) -> CalendarDay {
        CalendarDay(now, calendar: calendar)
    }

    /// "yyyy-MM-dd"
    public var isoString: String {
        func pad(_ value: Int, _ width: Int) -> String {
            let digits = String(value)
            return String(repeating: "0", count: max(0, width - digits.count)) + digits
        }
        return "\(pad(year, 4))-\(pad(month, 2))-\(pad(day, 2))"
    }

    public var description: String { isoString }

    /// Whole days from `self` to `other` (negative if `other` is earlier).
    public func days(until other: CalendarDay) -> Int {
        other.julianDay - julianDay
    }

    public func adding(days: Int) -> CalendarDay {
        CalendarDay(julianDay: julianDay + days)
    }

    /// Midnight at the start of this day in `calendar`'s time zone.
    public func startDate(in calendar: Calendar = .current) -> Date {
        calendar.date(from: DateComponents(year: year, month: month, day: day)) ?? .distantPast
    }

    public static func < (lhs: CalendarDay, rhs: CalendarDay) -> Bool {
        lhs.julianDay < rhs.julianDay
    }

    // MARK: Julian day numbers (proleptic Gregorian)

    var julianDay: Int {
        Self.julianDay(year: year, month: month, day: day)
    }

    // Single letters below are the published algorithms' own names, kept so
    // the code can be checked against the papers line by line.
    // swiftlint:disable identifier_name

    private init(julianDay: Int) {
        // Richards' algorithm, inverse of julianDay(year:month:day:).
        let f = julianDay + 1401 + (((4 * julianDay + 274_277) / 146_097) * 3) / 4 - 38
        let e = 4 * f + 3
        let g = (e % 1461) / 4
        let h = 5 * g + 2
        let resolvedMonth = ((h / 153 + 2) % 12) + 1
        day = (h % 153) / 5 + 1
        month = resolvedMonth
        year = e / 1461 - 4716 + (12 + 2 - resolvedMonth) / 12
    }

    private static func julianDay(year: Int, month: Int, day: Int) -> Int {
        let a = (14 - month) / 12
        let y = year + 4800 - a
        let m = month + 12 * a - 3
        return day + (153 * m + 2) / 5 + 365 * y + y / 4 - y / 100 + y / 400 - 32045
    }

    // swiftlint:enable identifier_name

    private static func daysInMonth(year: Int, month: Int) -> Int {
        switch month {
        case 2:
            let leap = (year.isMultiple(of: 4) && !year.isMultiple(of: 100)) || year.isMultiple(of: 400)
            return leap ? 29 : 28
        case 4, 6, 9, 11:
            return 30
        default:
            return 31
        }
    }
}

extension CalendarDay: Codable {
    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self)
        guard let day = CalendarDay(isoString: String(raw.prefix(10))) else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Expected yyyy-MM-dd, got \(raw)")
        }
        self = day
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(isoString)
    }
}
