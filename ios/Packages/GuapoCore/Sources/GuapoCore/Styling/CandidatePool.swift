import Foundation

/// The hard filters: which pieces may appear in today's looks at all.
///
/// Clean pieces only, nothing your own fit notes rule out, warm enough (and
/// not too warm) for the forecast, and inside the occasion's formality range.
/// If that leaves no way to make a look, the weather filter is relaxed first,
/// then formality, and `relaxed` says so, so the app can explain it.
public struct CandidatePool: Sendable {
    public enum Relaxation: String, Sendable, Hashable {
        case weather, formality
    }

    public let context: StyleContext
    public let preferences: FitPreferences
    public let today: CalendarDay
    /// Every piece in the closet, filtered or not, for lookups.
    public let closet: [UUID: Item]
    /// Days since each piece was last worn (or added).
    public let idleDays: [UUID: Int]
    /// Allowed pieces per slot, longest-waiting first.
    public private(set) var bySlot: [OutfitSlot: [Item]] = [:]
    /// Each allowed piece's slot: a mid layer goes over a base top when one is
    /// allowed today, and stands in as the top when none is (see `Layering`).
    public private(set) var slots: [UUID: OutfitSlot] = [:]
    public private(set) var relaxed: Set<Relaxation> = []

    public init(
        items: [Item],
        stats: [UUID: WearStats],
        today: CalendarDay,
        context: StyleContext,
        profile: FitProfile = .empty,
        calendar: Calendar = .current
    ) {
        self.context = context
        self.today = today
        preferences = FitPreferences(profile: profile)
        closet = Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        idleDays = Dictionary(
            items.map { ($0.id, Freshness.idleDays(for: $0, stats: stats[$0.id], today: today, calendar: calendar)) },
            uniquingKeysWith: { first, _ in first }
        )

        let attempts: [Set<Relaxation>] = [[], [.weather], [.weather, .formality]]
        for relaxing in attempts {
            (bySlot, slots) = build(from: items, relaxing: relaxing)
            relaxed = relaxing
            if canMakeLook { break }
        }
    }

    public func candidates(for slot: OutfitSlot) -> [Item] {
        bySlot[slot] ?? []
    }

    /// The wire uses one primary slot per ref. Local combinations can also use a knit
    /// as the main top, or a shirt above an actual undershirt.
    func choices(for slot: OutfitSlot) -> [Item] {
        var items = candidates(for: slot)
        if slot == .top { items += candidates(for: .layer) }
        if slot == .layer, candidates(for: .top).contains(where: { Layering.kind($0) == .base }) {
            items += candidates(for: .top).filter { Layering.kind($0) == .shirt }
        }
        return items
    }

    public var allCandidates: [Item] {
        OutfitSlot.allCases.flatMap { candidates(for: $0) }
    }

    /// The slot this piece takes today (its category's slot when it isn't allowed).
    public func slot(of item: Item) -> OutfitSlot {
        slots[item.id] ?? Layering.role(of: item)
    }

    public func idleDays(_ item: Item) -> Int {
        idleDays[item.id] ?? 0
    }

    public func item(_ id: UUID?) -> Item? {
        id.flatMap { closet[$0] }
    }

    /// A look needs a top and bottoms, or a full-body piece.
    public var canMakeLook: Bool {
        (!candidates(for: .top).isEmpty && !candidates(for: .bottom).isEmpty) || !candidates(for: .fullBody).isEmpty
    }

    /// Whether any allowed piece has waited long enough to count for Rediscover.
    public var hasStalePieces: Bool {
        allCandidates.contains { idleDays($0) >= Freshness.staleAfterDays }
    }

    // MARK: Filters

    private func build(
        from items: [Item],
        relaxing: Set<Relaxation>
    ) -> (bySlot: [OutfitSlot: [Item]], slots: [UUID: OutfitSlot]) {
        let allowed = items.filter { allows($0, relaxing: relaxing) }
        let slots = Layering.slots(for: allowed)
        var result: [OutfitSlot: [Item]] = [:]
        for item in allowed {
            result[slots[item.id] ?? item.category.slot, default: []].append(item)
        }
        for slot in result.keys {
            result[slot]?.sort { a, b in
                let (aIdle, bIdle) = (idleDays(a), idleDays(b))
                if aIdle != bIdle { return aIdle > bIdle }
                return a.name.localizedStandardCompare(b.name) == .orderedAscending
            }
        }
        return (result, slots)
    }

    private func allows(_ item: Item, relaxing: Set<Relaxation>) -> Bool {
        // You asked for this piece: it's in, whatever the filters think.
        if item.id == context.pinned { return true }
        guard item.isAvailable, !FitRules.isRuledOut(item) else { return false }
        if !relaxing.contains(.formality), !withinFormality(item) { return false }
        if !relaxing.contains(.weather), !suitsWeather(item) { return false }
        return true
    }

    private func withinFormality(_ item: Item) -> Bool {
        guard let formality = item.formality else { return true }
        let bounds = context.formality
        switch Layering.role(of: item).category {
        case .top, .bottom, .fullBody:
            return bounds.contains(formality)
        case .shoes, .outerwear, .accessory:
            // A layer or shoe one step off is a deliberate contrast, not a mistake.
            return (bounds.lowerBound - 1...bounds.upperBound + 1).contains(formality)
        }
    }

    private func suitsWeather(_ item: Item) -> Bool {
        guard let weather = context.weather else {
            // No forecast: fall back to the season tags.
            let season = Season.current(for: today)
            return item.seasons.isEmpty || item.seasons.contains(season)
        }
        return Self.suits(item, weather)
    }

    static func suits(_ item: Item, _ weather: WeatherBrief) -> Bool {
        let subcategory = item.subcategory?.lowercased() ?? ""
        func named(_ words: String...) -> Bool { words.contains { subcategory.contains($0) } }
        let warmth = item.warmth ?? 3
        switch Layering.role(of: item).category {
        case .outerwear:
            // No layer on a warm dry day, and no heavy coat on a mild one.
            return weather.allowsJacket(item)
        case .top where Layering.isMidLayer(item):
            // Worn over a top, so it needs a day cool enough for two.
            return warmth <= weather.maxTopWarmth + 1 && weather.lowC < 20
        case .top, .fullBody:
            return warmth <= weather.maxTopWarmth + 1 && !(named("tank") && weather.highC < 15)
        case .bottom:
            return !(named("shorts") && weather.highC < 15)
        case .shoes:
            return !(named("sandal", "slide", "flip") && (weather.highC < 15 || weather.wet))
        case .accessory:
            return !(named("beanie", "scarf", "gloves") && weather.lowC >= 16)
        }
    }
}
