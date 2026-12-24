import Foundation

/// What you're dressing for. Raw values are the `occasions` list in
/// taxonomy.json (the Edge Functions and the database CHECKs use the same ids).
public enum Occasion: String, CaseIterable, Codable, Sendable, Identifiable {
    case everyday
    // `class` is a Swift keyword, so the case has another name; the wire id is still "class".
    case school = "class"
    case work
    case date
    case interview
    case goingOut = "going_out"
    case gym
    case familyDinner = "family_dinner"

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .everyday: "Everyday"
        case .school: "Class"
        case .work: "Work"
        case .date: "Date"
        case .interview: "Interview"
        case .goingOut: "Going out"
        case .gym: "Gym"
        case .familyDinner: "Family dinner"
        }
    }

    /// Formality a top, bottom or full-body piece may have for this occasion.
    /// Shoes, layers and accessories get one step of slack (see `CandidatePool`).
    public var formality: ClosedRange<Int> {
        switch self {
        case .everyday, .school: 1...3
        case .work: 2...4
        case .date, .goingOut, .familyDinner: 2...4
        case .interview: 3...5
        case .gym: 1...2
        }
    }

    /// Occasions where being comfortable matters more than looking sharp.
    public var impliesComfort: Bool {
        self == .gym
    }

    /// Vibes that suit the occasion, used as a soft nudge in the rubric.
    public var favoredVibes: Set<Vibe> {
        switch self {
        case .everyday, .school: []
        case .work: [.smartCasual, .classic, .tailored, .minimal]
        case .date: [.classic, .minimal, .oldMoney, .smartCasual]
        case .interview: [.tailored, .classic, .minimal, .smartCasual]
        case .goingOut: [.streetwear, .edgy, .minimal, .classic]
        case .gym: [.athleisure]
        case .familyDinner: [.classic, .smartCasual, .prep, .oldMoney]
        }
    }
}

/// Turns a dress code written in plain words into formality bounds. Anything
/// it doesn't recognize goes to the stylist model as-is (`read_as` reports
/// how the model understood it).
public enum DressCode {
    /// Most specific phrases first: "business casual" must win over "casual".
    private static let table: [(phrases: [String], bounds: ClosedRange<Int>)] = [
        (["black tie", "white tie", "black-tie", "gala"], 5...5),
        (["cocktail", "semi-formal", "semiformal", "semi formal"], 4...5),
        (["business formal", "formal"], 4...5),
        (["business casual"], 3...4),
        (["smart casual", "smart-casual", "dressy casual"], 2...4),
        (["dressy", "dressed up"], 3...5),
        (["athletic", "athleisure", "workout", "sporty"], 1...2),
        (["casual", "relaxed", "laid back", "laid-back"], 1...3),
    ]

    public static func formality(for text: String?) -> ClosedRange<Int>? {
        guard let text else { return nil }
        let lowered = text.lowercased()
        for entry in table where entry.phrases.contains(where: { Phrase.mentions($0, in: lowered) }) {
            return entry.bounds
        }
        return nil
    }
}

/// Finding a phrase in what you typed.
enum Phrase {
    private static let negations: Set<String> = ["not", "no", "avoid", "nothing", "never", "without", "isn't", "isnt", "non"]

    /// Whole words only ("informal" isn't "formal", "prepared" isn't "prep"),
    /// and not right after a negation ("nothing too dressy", "non-formal").
    /// `text` should already be lowercased.
    static func mentions(_ phrase: String, in text: String) -> Bool {
        let pattern = "\\b" + NSRegularExpression.escapedPattern(for: phrase.lowercased()) + "\\b"
        var searchStart = text.startIndex
        while let range = text.range(of: pattern, options: .regularExpression, range: searchStart..<text.endIndex) {
            let before = text[..<range.lowerBound]
                .split { !$0.isLetter && $0 != "'" }
                .suffix(2)
            if !before.contains(where: { negations.contains(String($0)) }) { return true }
            searchStart = range.upperBound
        }
        return false
    }
}
