import Foundation
import GuapoCore
import Testing
@testable import Guapo

@Suite("Copy")
struct CopyTests {
    @Test(arguments: [
        (0, "today"), (1, "a day"), (9, "9 days"), (41, "six weeks"), (58, "eight weeks"),
        (95, "three months"), (400, "over a year"), (800, "two years"),
    ])
    func durationsReadNaturally(days: Int, expected: String) {
        #expect(Copy.duration(days: days) == expected)
    }

    @Test func wearCounts() {
        #expect(Copy.wearCount(0) == "Never worn")
        #expect(Copy.wearCount(1) == "Worn once")
        #expect(Copy.wearCount(2) == "Worn twice")
        #expect(Copy.wearCount(14) == "Worn 14 times")
    }

    @Test func lookNamesFollowColorAndStructure() throws {
        let snapshot = SampleCloset.snapshot()
        let byName = Dictionary(uniqueKeysWithValues: snapshot.items.map { ($0.name, $0) })
        let coat = try #require(byName["Long charcoal coat"])
        let quarterZip = try #require(byName["Brown quarter-zip"])
        let trousers = try #require(byName["Grey wide-leg trousers"])

        let layered = Copy.lookName(for: [coat, quarterZip, trousers])
        #expect(layered.emphasis == "layer")

        let empty = Copy.lookName(for: [])
        #expect(empty.lead + empty.emphasis == "Lay it out")
    }

    @Test func staleTagsNameThePiece() throws {
        let coat = try #require(SampleCloset.snapshot().items.first { $0.category == .outerwear })
        #expect(Copy.staleTag(for: coat, idleDays: 41, everWorn: true).hasSuffix("not worn in 41 days"))
        #expect(Copy.staleTag(for: coat, idleDays: 41, everWorn: false).hasSuffix("never worn yet"))
    }

    @Test func cardSubtitlesTellTheStaleStory() {
        let today = CalendarDay.today()
        let old = Item.fixture(createdAt: today.adding(days: -45).startDate())
        func subtitle(_ item: Item, wornDaysAgo: Int?, count: Int = 3) -> String {
            let stats = wornDaysAgo.map { WearStats(itemID: item.id, wearCount: count, lastWornOn: today.adding(days: -$0)) }
            return Copy.cardSubtitle(for: item, stats: stats, today: today)
        }

        #expect(subtitle(old, wornDaysAgo: nil) == "45 days, never worn")
        #expect(subtitle(old, wornDaysAgo: 40) == "Not worn in 40 days")
        #expect(subtitle(old, wornDaysAgo: 2) == "Worn 3 times")
        #expect(subtitle(.fixture(), wornDaysAgo: nil) == "Never worn")

        var washing = old
        washing.status = .laundry
        #expect(subtitle(washing, wornDaysAgo: 40) == "In the wash")
        washing.status = .stored
        #expect(subtitle(washing, wornDaysAgo: 40) == "Stored")
    }

    @Test func lastWornCountsBack() {
        let today = CalendarDay.today()
        let id = UUID()
        func worn(_ daysAgo: Int) -> String? {
            Copy.lastWorn(WearStats(itemID: id, wearCount: 1, lastWornOn: today.adding(days: -daysAgo)), today: today)
        }
        #expect(Copy.lastWorn(nil, today: today) == nil)
        #expect(Copy.lastWorn(WearStats(itemID: id, wearCount: 0, lastWornOn: nil), today: today) == nil)
        #expect(worn(0) == "Worn today")
        #expect(worn(1) == "Worn yesterday")
        #expect(worn(12) == "Last worn 12 days ago")
    }

    @Test(arguments: [
        ("jeans", true), ("chelsea boots", true), ("loafers", true), ("trousers", true),
        ("dress", false), ("coat", false), ("quarter-zip", false), ("", false),
    ])
    func garmentNounsAgreeInNumber(noun: String, isPlural: Bool) {
        #expect(Copy.isPlural(noun) == isPlural)
    }

    @Test func secondsReadNaturally() {
        #expect(Copy.seconds(1) == "1 second")
        #expect(Copy.seconds(42) == "42 seconds")
    }

    @Test func capitalizedFirstLeavesTheRestAlone() {
        #expect("quarter-zip".capitalizedFirst == "Quarter-zip")
        #expect("".capitalizedFirst.isEmpty)
        #expect("NYC tee".capitalizedFirst == "NYC tee")
    }
}
