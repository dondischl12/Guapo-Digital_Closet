import Foundation

/// A small, realistic closet for SwiftUI previews, demo mode and tests.
/// Ids are fixed so previews and snapshots are stable; dates are relative to
/// `today` so "last worn 41 days ago" stays true whenever you open it.
public enum SampleCloset {
    /// Paths under this prefix have no real photo; the app draws a fabric-swatch placeholder.
    public static let demoPathPrefix = "demo/"

    public struct Snapshot: Sendable {
        public let items: [Item]
        public let stats: [UUID: WearStats]
        public let fitProfile: FitProfile
    }

    private struct Spec {
        let id: String
        let name: String
        let category: GarmentCategory
        let subcategory: String
        let colors: [GarmentColor]
        let pattern: GarmentPattern
        let formality: Int
        let warmth: Int
        let seasons: [Season]
        let fit: GarmentFit
        let vibes: [Vibe]
        let fabric: String
        let addedDaysAgo: Int
        let lastWornDaysAgo: Int?
        let wearCount: Int
        var status: ItemStatus = .available
        var singleShoe = false
    }

    // A table: one piece per entry, laid out for reading down the columns.
    // swiftformat:disable wrap wrapArguments indent
    private static let specs: [Spec] = [
        Spec(id: "0C0A7000-0000-4000-8000-000000000001", name: "Long charcoal coat", category: .outerwear,
             subcategory: "overcoat", colors: [.charcoal], pattern: .solid, formality: 4, warmth: 5,
             seasons: [.fall, .winter], fit: .relaxed, vibes: [.minimal, .tailored], fabric: "wool blend",
             addedDaysAgo: 400, lastWornDaysAgo: 41, wearCount: 3),
        Spec(id: "0C0A7000-0000-4000-8000-000000000002", name: "Brown quarter-zip", category: .top,
             subcategory: "quarter-zip", colors: [.chocolate], pattern: .solid, formality: 3, warmth: 4,
             seasons: [.fall, .winter], fit: .regular, vibes: [.oldMoney, .classic], fabric: "merino wool",
             addedDaysAgo: 300, lastWornDaysAgo: 6, wearCount: 9),
        Spec(id: "0C0A7000-0000-4000-8000-000000000003", name: "Grey wide-leg trousers", category: .bottom,
             subcategory: "wide-leg trousers", colors: [.grey], pattern: .solid, formality: 4, warmth: 3,
             seasons: [.spring, .fall, .winter], fit: .relaxed, vibes: [.tailored, .minimal], fabric: "wool",
             addedDaysAgo: 280, lastWornDaysAgo: 3, wearCount: 12),
        Spec(id: "0C0A7000-0000-4000-8000-000000000004", name: "White sneakers", category: .shoes,
             subcategory: "sneakers", colors: [.white], pattern: .solid, formality: 2, warmth: 2,
             seasons: [.spring, .summer, .fall], fit: .regular, vibes: [.minimal, .streetwear], fabric: "leather",
             addedDaysAgo: 500, lastWornDaysAgo: 1, wearCount: 22),
        Spec(id: "0C0A7000-0000-4000-8000-000000000005", name: "Suede boots", category: .shoes,
             subcategory: "chelsea boots", colors: [.brown], pattern: .solid, formality: 3, warmth: 3,
             seasons: [.fall, .winter], fit: .regular, vibes: [.classic, .workwear], fabric: "suede",
             addedDaysAgo: 360, lastWornDaysAgo: 19, wearCount: 7, singleShoe: true),
        Spec(id: "0C0A7000-0000-4000-8000-000000000006", name: "Oatmeal crewneck", category: .top,
             subcategory: "crewneck", colors: [.oatmeal], pattern: .textured, formality: 2, warmth: 4,
             seasons: [.fall, .winter], fit: .relaxed, vibes: [.minimal, .classic], fabric: "wool blend",
             addedDaysAgo: 90, lastWornDaysAgo: nil, wearCount: 0),
        Spec(id: "0C0A7000-0000-4000-8000-000000000007", name: "Navy overshirt", category: .top,
             subcategory: "overshirt", colors: [.navy], pattern: .solid, formality: 3, warmth: 3,
             seasons: [.spring, .fall], fit: .regular, vibes: [.workwear, .smartCasual], fabric: "cotton twill",
             addedDaysAgo: 220, lastWornDaysAgo: 33, wearCount: 5),
        Spec(id: "0C0A7000-0000-4000-8000-000000000008", name: "Indigo straight jeans", category: .bottom,
             subcategory: "jeans", colors: [.indigo], pattern: .solid, formality: 2, warmth: 3,
             seasons: [.spring, .fall, .winter], fit: .regular, vibes: [.classic, .workwear], fabric: "denim",
             addedDaysAgo: 600, lastWornDaysAgo: 2, wearCount: 31),
        Spec(id: "0C0A7000-0000-4000-8000-000000000009", name: "Olive cargos", category: .bottom,
             subcategory: "cargos", colors: [.olive], pattern: .solid, formality: 2, warmth: 3,
             seasons: [.spring, .fall], fit: .relaxed, vibes: [.streetwear, .outdoor], fabric: "cotton ripstop",
             addedDaysAgo: 150, lastWornDaysAgo: 58, wearCount: 2),
        Spec(id: "0C0A7000-0000-4000-8000-00000000000A", name: "Cream heavyweight tee", category: .top,
             subcategory: "t-shirt", colors: [.cream], pattern: .solid, formality: 1, warmth: 2,
             seasons: [.spring, .summer, .fall], fit: .oversized, vibes: [.minimal, .streetwear],
             fabric: "heavyweight cotton", addedDaysAgo: 60, lastWornDaysAgo: 4, wearCount: 6,
             status: .laundry),
        Spec(id: "0C0A7000-0000-4000-8000-00000000000B", name: "Camel wool trench", category: .outerwear,
             subcategory: "trench coat", colors: [.camel], pattern: .solid, formality: 4, warmth: 4,
             seasons: [.fall, .spring], fit: .regular, vibes: [.oldMoney, .classic], fabric: "wool gabardine",
             addedDaysAgo: 45, lastWornDaysAgo: nil, wearCount: 0),
        Spec(id: "0C0A7000-0000-4000-8000-00000000000C", name: "Black penny loafers", category: .shoes,
             subcategory: "loafers", colors: [.black], pattern: .solid, formality: 4, warmth: 2,
             seasons: [.spring, .summer, .fall, .winter], fit: .regular, vibes: [.prep, .oldMoney],
             fabric: "leather", addedDaysAgo: 330, lastWornDaysAgo: 72, wearCount: 4),
        Spec(id: "0C0A7000-0000-4000-8000-00000000000D", name: "Grey ribbed beanie", category: .accessory,
             subcategory: "beanie", colors: [.grey], pattern: .textured, formality: 1, warmth: 4,
             seasons: [.fall, .winter], fit: .regular, vibes: [.streetwear, .outdoor], fabric: "wool",
             addedDaysAgo: 700, lastWornDaysAgo: 12, wearCount: 14),
        Spec(id: "0C0A7000-0000-4000-8000-00000000000E", name: "Black down puffer", category: .outerwear,
             subcategory: "puffer", colors: [.black], pattern: .solid, formality: 2, warmth: 5,
             seasons: [.winter], fit: .oversized, vibes: [.streetwear, .outdoor], fabric: "nylon",
             addedDaysAgo: 800, lastWornDaysAgo: 9, wearCount: 40, status: .stored),
    ]
    // swiftformat:enable wrap wrapArguments indent

    public static func snapshot(today: CalendarDay = .today(), calendar: Calendar = .current) -> Snapshot {
        var items: [Item] = []
        var stats: [UUID: WearStats] = [:]
        for spec in specs {
            // Swift note: `UUID(uuidString:)` returns an Optional because the
            // string might be malformed; these literals are known-good.
            let id = UUID(uuidString: spec.id)!
            let folder = "\(demoPathPrefix)items/\(id.lowercasedString)"
            items.append(Item(
                id: id,
                createdAt: today.adding(days: -spec.addedDaysAgo).startDate(in: calendar).addingTimeInterval(9 * 3600),
                imagePath: folder + "/original.jpg",
                cutoutPath: folder + "/cutout.png",
                name: spec.name,
                category: spec.category,
                subcategory: spec.subcategory,
                colors: spec.colors,
                pattern: spec.pattern,
                formality: spec.formality,
                seasons: spec.seasons,
                warmth: spec.warmth,
                fit: spec.fit,
                vibes: spec.vibes,
                fabric: spec.fabric,
                fitNotes: spec.name == "Brown quarter-zip" ? "Hem sits high on me; best with high-rise bottoms." : nil,
                status: spec.status,
                singleShoe: spec.singleShoe
            ))
            stats[id] = WearStats(
                itemID: id,
                wearCount: spec.wearCount,
                lastWornOn: spec.lastWornDaysAgo.map { today.adding(days: -$0) }
            )
        }
        return Snapshot(
            items: items,
            stats: stats,
            fitProfile: FitProfile(heightCm: 183, notes: ["Long torso", "Prefer relaxed tops", "Size down in knitwear"])
        )
    }

    /// The mockup's look: coat, quarter-zip, wide-leg trousers, white sneakers.
    public static var signatureLook: Look {
        Look([
            .outerwear: UUID(uuidString: specs[0].id)!,
            .top: UUID(uuidString: specs[1].id)!,
            .bottom: UUID(uuidString: specs[2].id)!,
            .shoes: UUID(uuidString: specs[3].id)!,
        ])
    }

    /// Plausible cutout aspect ratios by category, for placeholder layout.
    public static func placeholderAspectRatio(for category: GarmentCategory) -> Double {
        switch category {
        case .outerwear: 0.78
        case .top: 1.05
        case .bottom: 0.52
        case .fullBody: 0.48
        case .shoes: 1.7
        case .accessory: 1.2
        }
    }
}
