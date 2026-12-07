import Foundation
@testable import GuapoCore

/// Boston time, so day boundaries in tests match how the app is used.
let boston: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "America/New_York")!
    return calendar
}()

let testToday = CalendarDay(year: 2026, month: 12, day: 7)!

func makeItem(
    _ name: String,
    _ category: GarmentCategory,
    colors: [GarmentColor] = [.black],
    addedDaysAgo: Int = 100,
    status: ItemStatus = .available,
    seasons: [Season] = [],
    singleShoe: Bool = false,
    id: UUID = UUID()
) -> Item {
    Item(
        id: id,
        createdAt: testToday.adding(days: -addedDaysAgo).startDate(in: boston).addingTimeInterval(12 * 3600),
        imagePath: "owner/items/\(id.lowercasedString)/original.jpg",
        cutoutPath: "owner/items/\(id.lowercasedString)/cutout.png",
        name: name,
        category: category,
        colors: colors,
        seasons: seasons,
        status: status,
        singleShoe: singleShoe
    )
}

func wornDaysAgo(_ days: Int?, count: Int = 1, for item: Item) -> WearStats {
    WearStats(itemID: item.id, wearCount: days == nil ? 0 : count, lastWornOn: days.map { testToday.adding(days: -$0) })
}

/// Repository root, found relative to this file (…/ios/Packages/GuapoCore/Tests/GuapoCoreTests/).
let repositoryRoot: URL = {
    var url = URL(fileURLWithPath: #filePath)
    for _ in 0..<6 { url.deleteLastPathComponent() }
    return url
}()
