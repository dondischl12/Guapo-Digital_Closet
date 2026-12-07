import Foundation

/// Everything you told the stylist about today, plus the weather.
public struct StyleContext: Codable, Hashable, Sendable {
    public var occasion: Occasion
    /// Your own words: a dress code ("cocktail") or a vibe ("old money but not try-hard").
    public var request: String?
    /// "Long day on my feet": avoid stiff fabrics and dress shoes.
    public var comfort: Bool
    /// Every look must include a piece idle for 30+ days, when there is one.
    public var rediscover: Bool
    /// "Build around this": every look must include it.
    public var pinned: UUID?
    public var weather: WeatherBrief?

    public static let maxRequestLength = 200

    public init(
        occasion: Occasion = .everyday,
        request: String? = nil,
        comfort: Bool = false,
        rediscover: Bool = false,
        pinned: UUID? = nil,
        weather: WeatherBrief? = nil
    ) {
        self.occasion = occasion
        self.request = Self.clean(request)
        self.comfort = comfort
        self.rediscover = rediscover
        self.pinned = pinned
        self.weather = weather
    }

    /// Trimmed and capped; empty means none.
    public static func clean(_ request: String?) -> String? {
        guard let trimmed = request?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        return String(trimmed.prefix(maxRequestLength))
    }

    /// A recognized dress code wins over the occasion's default range.
    public var formality: ClosedRange<Int> {
        DressCode.formality(for: request) ?? occasion.formality
    }

    public var wantsComfort: Bool {
        comfort || occasion.impliesComfort
    }

    /// Vibes the occasion favors, plus any taxonomy vibe named in your request.
    public var favoredVibes: Set<Vibe> {
        var vibes = occasion.favoredVibes
        if let request {
            let lowered = request.lowercased()
            for vibe in Vibe.allCases where Phrase.mentions(vibe.label, in: lowered) {
                vibes.insert(vibe)
            }
        }
        return vibes
    }
}

/// Fit notes the rubric can act on. Free-text notes still reach the stylist
/// model verbatim; these are the ones simple enough to score on the phone.
public struct FitPreferences: Hashable, Sendable {
    public var longTorso = false
    public var shortTorso = false
    public var prefersRelaxedTops = false
    public var avoidsSkinnyFits = false
    public var slimBuild = false

    public init() {}

    public init(profile: FitProfile) {
        let notes = profile.notes.map { $0.lowercased() }
        func any(_ phrases: String...) -> Bool {
            notes.contains { note in phrases.contains { note.contains($0) } }
        }
        longTorso = any("long torso")
        shortTorso = any("short torso")
        prefersRelaxedTops = any("relaxed top", "prefer relaxed", "loose top")
        avoidsSkinnyFits = any("avoid skinny", "no skinny", "hate skinny", "avoid slim")
        slimBuild = any("slim build", "skinny build", "thin build")
    }

    /// 0…1 for how well one piece suits these notes, with the note that cost it.
    public func fit(of item: Item) -> (factor: Double, reason: String?) {
        var factor = 1.0
        var reason: String?
        let notes = item.fitNotes?.lowercased() ?? ""
        let isTop = item.category == .top
        if isTop, longTorso, item.fit == .cropped || FitRules.runsShort(notes) {
            factor *= 0.45
            reason = "Runs short with a long torso"
        }
        if isTop, shortTorso, item.fit == .oversized {
            factor *= 0.8
        }
        if isTop, prefersRelaxedTops, item.fit == .slim {
            factor *= 0.6
            reason = reason ?? "You prefer relaxed tops"
        }
        if isTop, prefersRelaxedTops, item.fit == .relaxed || item.fit == .oversized {
            factor = min(1, factor * 1.1)
        }
        if item.category == .bottom, avoidsSkinnyFits, item.fit == .slim {
            factor *= 0.5
            reason = reason ?? "You avoid skinny fits"
        }
        if slimBuild, item.fit == .oversized, item.category != .outerwear {
            factor *= 0.85
        }
        return (min(1, factor), reason)
    }
}

/// What your own fit notes on a piece say about wearing it.
public enum FitRules {
    /// Notes that mean "don't put this in a look", whatever the occasion.
    private static let ruledOutPhrases = [
        "doesn't fit", "doesnt fit", "does not fit", "too small", "too tight", "too big",
        "needs tailoring", "need to tailor", "don't wear", "dont wear", "do not wear", "broken", "ripped",
    ]

    public static func isRuledOut(_ item: Item) -> Bool {
        guard let notes = item.fitNotes?.lowercased(), !notes.isEmpty else { return false }
        return ruledOutPhrases.contains { notes.contains($0) }
    }

    static func runsShort(_ notes: String) -> Bool {
        ["crops short", "cropped on me", "runs short", "short on me", "rides up", "too short"]
            .contains { notes.contains($0) }
    }
}
