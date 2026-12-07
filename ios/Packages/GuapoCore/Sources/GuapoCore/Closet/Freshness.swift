import Foundation

/// "How long has this been waiting its turn?", the input that breaks the
/// same-5-outfits rotation.
public enum Freshness {
    /// Pieces idle this long get the terracotta dot and count for Rediscover.
    public static let staleAfterDays = 30

    /// Days since the item was last worn; never-worn items count from the day they were added.
    public static func idleDays(
        for item: Item,
        stats: WearStats?,
        today: CalendarDay,
        calendar: Calendar = .current
    ) -> Int {
        let since = stats?.lastWornOn ?? CalendarDay(item.createdAt, calendar: calendar)
        return max(0, since.days(until: today))
    }

    public static func isStale(
        _ item: Item,
        stats: WearStats?,
        today: CalendarDay,
        calendar: Calendar = .current
    ) -> Bool {
        idleDays(for: item, stats: stats, today: today, calendar: calendar) >= staleAfterDays
    }
}

/// The three numbers at the top of the Wardrobe screen.
public struct ClosetSummary: Equatable, Sendable {
    public let pieceCount: Int
    /// Distinct pieces worn since the first of this month.
    public let wornThisMonth: Int
    /// Available pieces idle for `Freshness.staleAfterDays` or more.
    public let waitingTheirTurn: Int
    public let inTheWash: Int

    public init(items: [Item], stats: [UUID: WearStats], today: CalendarDay, calendar: Calendar = .current) {
        // Swift note: `!` is safe because day 1 of a valid month always exists.
        let monthStart = CalendarDay(year: today.year, month: today.month, day: 1)!
        pieceCount = items.count
        wornThisMonth = items.count(where: { item in
            guard let last = stats[item.id]?.lastWornOn else { return false }
            return last >= monthStart && last <= today
        })
        waitingTheirTurn = items.count(where: { item in
            item.isAvailable && Freshness.isStale(item, stats: stats[item.id], today: today, calendar: calendar)
        })
        inTheWash = items.count(where: { $0.status == .laundry })
    }
}
