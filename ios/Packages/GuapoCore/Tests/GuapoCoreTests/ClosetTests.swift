import Foundation
import Testing
@testable import GuapoCore

@Suite("Freshness and summary")
struct FreshnessTests {
    @Test func idleDaysCountFromLastWear() {
        let coat = makeItem("Coat", .outerwear, addedDaysAgo: 400)
        #expect(Freshness.idleDays(for: coat, stats: wornDaysAgo(41, for: coat), today: testToday, calendar: boston) == 41)
    }

    @Test func neverWornPiecesCountFromWhenTheyWereAdded() {
        let new = makeItem("New tee", .top, addedDaysAgo: 3)
        let old = makeItem("Forgotten tee", .top, addedDaysAgo: 90)
        #expect(Freshness.idleDays(for: new, stats: nil, today: testToday, calendar: boston) == 3)
        #expect(!Freshness.isStale(new, stats: nil, today: testToday, calendar: boston))
        #expect(Freshness.isStale(old, stats: wornDaysAgo(nil, for: old), today: testToday, calendar: boston))
    }

    @Test func staleThresholdIsInclusive() {
        let item = makeItem("Shirt", .top)
        #expect(Freshness.isStale(item, stats: wornDaysAgo(30, for: item), today: testToday, calendar: boston))
        #expect(!Freshness.isStale(item, stats: wornDaysAgo(29, for: item), today: testToday, calendar: boston))
    }

    @Test func summaryCountsTheWardrobeHeader() {
        let wornToday = makeItem("A", .top)
        let wornLastMonth = makeItem("B", .bottom)
        let stale = makeItem("C", .outerwear)
        let staleInWash = makeItem("D", .top, status: .laundry)
        let items = [wornToday, wornLastMonth, stale, staleInWash]
        let stats = [
            wornToday.id: wornDaysAgo(0, for: wornToday),
            wornLastMonth.id: wornDaysAgo(10, for: wornLastMonth), // Nov 27
            stale.id: wornDaysAgo(45, for: stale),
            staleInWash.id: wornDaysAgo(60, for: staleInWash),
        ]
        let summary = ClosetSummary(items: items, stats: stats, today: testToday, calendar: boston)
        #expect(summary.pieceCount == 4)
        #expect(summary.wornThisMonth == 1)
        #expect(summary.waitingTheirTurn == 1, "laundry doesn't count as waiting")
        #expect(summary.inTheWash == 1)
    }
}

@Suite("Closet query")
struct ClosetQueryTests {
    let coat = makeItem("Long charcoal coat", .outerwear, colors: [.charcoal], addedDaysAgo: 400)
    let crew = makeItem("Oatmeal crewneck", .top, colors: [.oatmeal], addedDaysAgo: 5)
    let jeans = makeItem("Indigo jeans", .bottom, colors: [.indigo], addedDaysAgo: 50, status: .laundry)
    let tee = makeItem("Crème tee", .top, colors: [.cream], addedDaysAgo: 20)

    var items: [Item] { [coat, crew, jeans, tee] }
    var stats: [UUID: WearStats] {
        [
            coat.id: wornDaysAgo(41, count: 3, for: coat),
            crew.id: wornDaysAgo(nil, for: crew),
            jeans.id: wornDaysAgo(1, count: 31, for: jeans),
            tee.id: wornDaysAgo(2, count: 6, for: tee),
        ]
    }

    func run(_ query: ClosetQuery) -> [String] {
        query.apply(to: items, stats: stats, today: testToday, calendar: boston).map(\.name)
    }

    @Test func filtersByCategoryAndStatus() {
        #expect(run(ClosetQuery(category: .top, sort: .name)) == ["Crème tee", "Oatmeal crewneck"])
        #expect(run(ClosetQuery(status: .laundry)) == ["Indigo jeans"])
    }

    @Test func searchIsCaseAndDiacriticInsensitiveAcrossFields() {
        #expect(run(ClosetQuery(searchText: "CREME")) == ["Crème tee"])
        #expect(run(ClosetQuery(searchText: "charcoal outerwear")) == ["Long charcoal coat"])
        #expect(run(ClosetQuery(searchText: "in the wash")) == ["Indigo jeans"])
        #expect(run(ClosetQuery(searchText: "tops, oatmeal")) == ["Oatmeal crewneck"])
        #expect(run(ClosetQuery(searchText: "velvet")).isEmpty)
    }

    @Test func sortsByRecencyWearAndIdleness() {
        #expect(run(ClosetQuery(sort: .recentlyAdded)) == ["Oatmeal crewneck", "Crème tee", "Indigo jeans", "Long charcoal coat"])
        #expect(run(ClosetQuery(sort: .mostWorn)).first == "Indigo jeans")
        #expect(run(ClosetQuery(sort: .longestUnworn)) == ["Long charcoal coat", "Oatmeal crewneck", "Crème tee", "Indigo jeans"])
    }

    @Test func reportsWhetherItIsFiltering() {
        #expect(!ClosetQuery().isFiltering)
        #expect(!ClosetQuery(searchText: "   ").isFiltering)
        #expect(ClosetQuery(category: .shoes).isFiltering)
    }
}
