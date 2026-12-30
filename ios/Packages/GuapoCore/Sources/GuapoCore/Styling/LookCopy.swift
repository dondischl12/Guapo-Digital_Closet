import Foundation

/// Names and reasons for looks built on the phone (offline, demo mode, or
/// when the stylist model is unavailable), in the same voice as the model's:
/// plain, specific, a little warm, never cute.
public enum LookCopy {
    // MARK: Names

    /// "The quiet layer", "The rust edit", "The dark silhouette". A name in
    /// `taken` gets another noun ("The quiet mix") so a set of looks reads as three.
    public static func name(for items: [Item], avoiding taken: Set<String> = []) -> String {
        guard !items.isEmpty else { return "Today's look" }
        let nouns = if items.contains(where: { $0.category == .outerwear }) {
            ["layer", "cover", "outer edit"]
        } else if items.contains(where: { $0.category == .fullBody }) {
            ["silhouette", "line", "column"]
        } else {
            ["edit", "mix", "pairing"]
        }
        let adjective = adjective(for: items)
        let names = (nouns + ["contrast", "base", "combination"]).map { "The \(adjective) \($0)" }
        return names.first { !taken.contains($0) } ?? names[0]
    }

    private static func adjective(for items: [Item]) -> String {
        let colors = items.compactMap(\.dominantColor)
        let accents = colors.filter { !$0.isNeutral }
        return if accents.count == 1, let accent = accents.first {
            accent.label.lowercased()
        } else if accents.count > 1 {
            "bold"
        } else if Set(colors.map(\.temperature)).subtracting([.neutral]).count <= 1 {
            colors.allSatisfy { $0.luminance < 0.2 } ? "dark" : "tonal"
        } else {
            "quiet"
        }
    }

    // MARK: Reasons

    /// One or two short sentences, at most 160 characters: the longest-waiting
    /// piece if one has waited, else what the look gets right, then what it
    /// does about the weather.
    public static func reason(for pieces: [OutfitSlot: Item], pool: CandidatePool) -> String {
        guard !pieces.isEmpty else { return "" }
        let score = OutfitRubric(pool: pool).score(pieces)
        var sentences: [String] = []
        if !pool.context.rediscover, pieces[.top]?.pattern == .graphic, pieces[.bottom]?.pattern == .solid, pieces[.layer] == nil {
            sentences.append("Keep the graphic in view. The solid bottom gives it room.")
        } else if let waiting = longestWaiting(in: pieces, pool: pool) {
            let noun = noun(for: waiting.item)
            let verb = isPlural(noun) ? "have" : "has"
            sentences.append("The \(noun) \(verb) waited \(duration(days: waiting.days)) for this.")
        } else if let strength = strength(of: pieces, score: score, context: pool.context) {
            sentences.append(strength)
        }
        if let weather = weatherLine(for: pieces, context: pool.context) {
            sentences.append(weather)
        }
        if sentences.isEmpty {
            sentences.append("Try the base on first, then check where the hem meets the shoes.")
        }
        var text = ""
        for sentence in sentences where text.isEmpty || text.utf16.count + 1 + sentence.utf16.count <= 160 {
            text += text.isEmpty ? sentence : " " + sentence
        }
        return text.clipped(to: 160)
    }

    private static func longestWaiting(in pieces: [OutfitSlot: Item], pool: CandidatePool) -> (item: Item, days: Int)? {
        let ordered = OutfitSlot.allCases.compactMap { pieces[$0] }
        guard let item = ordered.max(by: { pool.idleDays($0) < pool.idleDays($1) }) else { return nil }
        let days = pool.idleDays(item)
        return days >= Freshness.staleAfterDays ? (item, days) : nil
    }

    private static func strength(of pieces: [OutfitSlot: Item], score: OutfitRubric.Score, context: StyleContext) -> String? {
        if let top = OutfitRubric.visibleTop(pieces), let bottom = pieces[.bottom], score[.silhouette] >= 0.95 {
            return "The \(noun(for: bottom)) and \(noun(for: top)) balance each other's shape."
        }
        let accents = OutfitSlot.allCases.compactMap { pieces[$0]?.dominantColor }.filter { !$0.isNeutral }
        if accents.count == 1, let accent = accents.first, score[.color] >= 0.9 {
            return "Neutrals, with \(accent.label.lowercased()) as the one accent."
        }
        if context.occasion != .everyday, score[.formality] >= 0.9 {
            return "Pitched right for \(occasionPhrase(context.occasion))."
        }
        if score[.cohesion] >= 0.95, let vibe = sharedVibe(pieces) {
            return "Every piece speaks \(vibe.label.lowercased())."
        }
        return nil
    }

    private static func weatherLine(for pieces: [OutfitSlot: Item], context: StyleContext) -> String? {
        guard let weather = context.weather else { return nil }
        let range = weather.rangeLabel
        if let layer = pieces[.outerwear], weather.needsLayer {
            if weather.wet, !OutfitRubric.mentions(layer, any: ["rain", "waterproof"]) {
                return "Check the forecast before relying on the \(noun(for: layer)) in rain."
            }
            let rain = weather.wet ? " and the rain" : ""
            return "The \(noun(for: layer)) handles \(range)\(rain)."
        }
        if let layer = pieces[.layer], let top = pieces[.top], pieces[.outerwear] == nil, weather.lowC < 17 {
            return "Try the \(noun(for: layer)) over the \(noun(for: top)) for \(range)."
        }
        if pieces[.outerwear] == nil, !weather.needsLayer, weather.highC >= 22 {
            return "Light enough for \(range)."
        }
        return nil
    }

    private static func sharedVibe(_ pieces: [OutfitSlot: Item]) -> Vibe? {
        let sets = OutfitSlot.allCases.compactMap { pieces[$0] }.map { Set($0.vibes) }.filter { !$0.isEmpty }
        guard sets.count >= 2, let first = sets.first else { return nil }
        let shared = sets.dropFirst().reduce(first) { $0.intersection($1) }
        return Vibe.allCases.first { shared.contains($0) }
    }

    static func occasionPhrase(_ occasion: Occasion) -> String {
        switch occasion {
        case .everyday: "every day"
        case .school: "class"
        case .work: "work"
        case .date: "a date"
        case .interview: "an interview"
        case .goingOut: "going out"
        case .gym: "the gym"
        case .familyDinner: "family dinner"
        }
    }

    /// "loafers", "coat": the subcategory if there is one, lowercased.
    static func noun(for item: Item) -> String {
        (item.subcategory ?? item.category.label).lowercased()
    }

    // MARK: Words

    /// "six", "eleven", then digits.
    public static func spelled(_ number: Int) -> String {
        guard (0...12).contains(number) else { return number.formatted() }
        let formatter = NumberFormatter()
        formatter.numberStyle = .spellOut
        formatter.locale = Locale(identifier: "en_US")
        return formatter.string(from: NSNumber(value: number)) ?? number.formatted()
    }

    /// "41 days", "six weeks", "three months".
    public static func duration(days: Int) -> String {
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

    /// Garment nouns are plural more often than not: jeans, loafers, chelsea boots.
    public static func isPlural(_ noun: String) -> Bool {
        guard let last = noun.split(separator: " ").last?.lowercased() else { return false }
        return last.hasSuffix("s") && !last.hasSuffix("ss")
    }
}
