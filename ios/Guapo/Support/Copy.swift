import Foundation
import GuapoCore

/// Small pieces of generated copy, kept in one place so the voice stays
/// consistent: plain, a little warm, never cute.
nonisolated enum Copy {
    /// "six", "eleven", then digits: the mockup writes "waited six weeks".
    static func spelled(_ number: Int) -> String {
        LookCopy.spelled(number)
    }

    /// "41 days", "six weeks", "three months".
    static func duration(days: Int) -> String {
        LookCopy.duration(days: days)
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
        LookCopy.isPlural(noun)
    }

    /// Editorial look names in the spirit of "The quiet layer", from color and structure.
    static func lookName(for items: [Item]) -> (lead: String, emphasis: String) {
        guard !items.isEmpty else { return ("Lay it ", "out") }
        return titleParts(LookCopy.name(for: items))
    }

    /// A look's name as the editorial title draws it: the last word in italics.
    static func titleParts(_ name: String) -> (lead: String, emphasis: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let space = trimmed.lastIndex(of: " ") else { return ("", trimmed) }
        return (String(trimmed[...space]), String(trimmed[trimmed.index(after: space)...]))
    }

    // MARK: Stylist

    /// "Read as smart casual to dressy · minimal, classic", from how the model
    /// understood a dress code or vibe in your words.
    static func readAs(_ readAs: StyleResponse.ReadAs) -> String? {
        var parts: [String] = []
        if let range = readAs.formality?.range {
            let low = formalityWord(range.lowerBound)
            let high = formalityWord(range.upperBound)
            parts.append(low == high ? low : "\(low) to \(high)")
        }
        if !readAs.vibes.isEmpty {
            parts.append(readAs.vibes.prefix(3).map { $0.label.lowercased() }.joined(separator: ", "))
        }
        return parts.isEmpty ? nil : "Read as " + parts.joined(separator: " · ")
    }

    static func formalityWord(_ level: Int) -> String {
        switch level {
        case ...1: "very casual"
        case 2: "casual"
        case 3: "smart casual"
        case 4: "dressy"
        default: "formal"
        }
    }

    static let inspoIntro = "A look from Pinterest, a friend, the street. "
        + "The stylist finds the closest outfit you own and names what's missing. The photo isn't kept."

    static let mirrorCheckIntro = "Snap a fit pic and get an honest read on proportion, color and fit, "
        + "measured against these notes. The photo isn't kept."

    static let stylistMissedNote = "The stylist's picks didn't fit today, so these were put together on your phone."

    /// Why the looks on screen came from the phone instead of the stylist.
    static func fallbackNote(for error: any Error) -> String {
        switch error {
        case BackendError.offline:
            "You're offline, so these were put together on your phone."
        case let error as URLError where [.notConnectedToInternet, .networkConnectionLost, .dataNotAllowed].contains(error.code):
            "You're offline, so these were put together on your phone."
        case BackendError.rateLimited:
            "The stylist needs a breather, so these were put together on your phone."
        case let BackendError.edgeFunction(_, code, _) where code == "daily_limit" || code == "daily_limit_everyone":
            "You've used today's styling requests, so these were put together on your phone."
        default:
            "The stylist didn't answer, so these were put together on your phone."
        }
    }

    /// When nothing in the closet quite met the day's rules.
    static func relaxedNote(_ relaxed: Set<CandidatePool.Relaxation>) -> String? {
        if relaxed.contains(.formality) {
            return "Nothing in your closet sits at that dress code, so these get as close as they can."
        }
        if relaxed.contains(.weather) {
            return "Your closet is short on pieces for this weather, so these stretch it."
        }
        return nil
    }
}

nonisolated extension String {
    var capitalizedFirst: String {
        guard let first else { return self }
        return first.uppercased() + dropFirst()
    }
}
