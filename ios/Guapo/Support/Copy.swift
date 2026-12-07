import Foundation
import GuapoCore

/// Small pieces of generated copy, kept in one place so the voice stays
/// consistent: plain, a little warm, never cute.
nonisolated enum Copy {
    /// "six", "eleven", then digits: the mockup writes "waited six weeks".
    static func spelled(_ number: Int) -> String {
        guard (0...12).contains(number) else { return number.formatted() }
        let formatter = NumberFormatter()
        formatter.numberStyle = .spellOut
        return formatter.string(from: NSNumber(value: number)) ?? number.formatted()
    }

    /// "41 days", "six weeks", "three months".
    static func duration(days: Int) -> String {
        switch days {
        case ..<1: "today"
        case 1: "a day"
        case 2..<14: "\(days) days"
        case 14..<60:
            "\(spelled(Int((Double(days) / 7).rounded()))) weeks"
        case 60..<365:
            "\(spelled(Int((Double(days) / 30.4).rounded()))) months"
        default:
            days < 730 ? "over a year" : "\(spelled(days / 365)) years"
        }
    }

    /// "1 second", "42 seconds".
    static func seconds(_ count: Int) -> String {
        count == 1 ? "1 second" : "\(count) seconds"
    }

    static func wearCount(_ count: Int) -> String {
        switch count {
        case 0: "Never worn"
        case 1: "Worn once"
        case 2: "Worn twice"
        default: "Worn \(count) times"
        }
    }

    static func lastWorn(_ stats: WearStats?, today: CalendarDay) -> String? {
        guard let last = stats?.lastWornOn else { return nil }
        let days = last.days(until: today)
        switch days {
        case ..<1: return "Worn today"
        case 1: return "Worn yesterday"
        default: return "Last worn \(days) days ago"
        }
    }

    /// The one line under a Wardrobe card: the stale story if there is one, else the count.
    static func cardSubtitle(for item: Item, stats: WearStats?, today: CalendarDay) -> String {
        if item.status == .laundry { return "In the wash" }
        if item.status == .stored { return "Stored" }
        let idle = Freshness.idleDays(for: item, stats: stats, today: today)
        if idle >= Freshness.staleAfterDays {
            return stats?.lastWornOn == nil ? "\(idle) days, never worn" : "Not worn in \(idle) days"
        }
        return wearCount(stats?.wearCount ?? 0)
    }

    /// "Coat · not worn in 41 days"
    static func staleTag(for item: Item, idleDays: Int, everWorn: Bool) -> String {
        let noun = (item.subcategory ?? item.category.label).capitalizedFirst
        return everWorn ? "\(noun) · not worn in \(idleDays) days" : "\(noun) · never worn yet"
    }

    /// The italic reason under Today's look.
    static func reason(for narrative: LookBuilder.Narrative, today _: CalendarDay) -> String {
        guard narrative.pieceCount > 0 else { return "" }
        if let piece = narrative.longestWaiting {
            let noun = piece.subcategory ?? piece.category.label.lowercased()
            let lead = narrative.staleCount > 1
                ? "Built around pieces you've been passing over."
                : "Mostly pieces you trust, with one you've been passing over."
            let verb = isPlural(noun) ? "have" : "has"
            return "\(lead) The \(noun) \(verb) waited \(duration(days: narrative.longestWaitingDays)) for this."
        }
        return "Clean, in season, and leaning on what you reach for least."
    }

    /// Garment nouns are plural more often than not: jeans, loafers, chelsea boots.
    static func isPlural(_ noun: String) -> Bool {
        guard let last = noun.split(separator: " ").last?.lowercased() else { return false }
        return last.hasSuffix("s") && !last.hasSuffix("ss")
    }

    /// Editorial look names in the spirit of "The quiet layer", from color and structure.
    static func lookName(for items: [Item]) -> (lead: String, emphasis: String) {
        guard !items.isEmpty else { return ("Lay it ", "out") }
        let noun = if items.contains(where: { $0.category == .outerwear }) {
            "layer"
        } else if items.contains(where: { $0.category == .fullBody }) {
            "silhouette"
        } else {
            "edit"
        }
        let colors = items.compactMap(\.dominantColor)
        let accents = colors.filter { !$0.isNeutral }
        let adjective: String = if accents.count == 1, let accent = accents.first {
            accent.label.lowercased()
        } else if accents.count > 1 {
            "bold"
        } else if Set(colors.map(\.temperature)).subtracting([.neutral]).count <= 1 {
            colors.allSatisfy { $0.luminance < 0.2 } ? "dark" : "tonal"
        } else {
            "quiet"
        }
        return ("The \(adjective) ", noun)
    }
}

nonisolated extension String {
    var capitalizedFirst: String {
        guard let first else { return self }
        return first.uppercased() + dropFirst()
    }
}
