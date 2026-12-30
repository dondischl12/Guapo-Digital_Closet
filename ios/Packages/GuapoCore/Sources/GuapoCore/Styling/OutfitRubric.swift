import Foundation

/// Scores an outfit on the brief's rubric. Prioritize the brief, weather, fit and cohesion.
/// Wear history breaks close ties. Weather, occasion and
/// comfort are mostly hard filters (`CandidatePool`), with a soft score here
/// for the in-between cases.
///
/// Every dimension is 0…1 and the total is their weighted mean, so scores
/// compare across looks of any size.
public struct OutfitRubric: Sendable {
    public enum Dimension: String, CaseIterable, Sendable {
        case silhouette, personalFit, freshness, color, formality, cohesion, texture, context

        public var weight: Double {
            switch self {
            case .silhouette, .personalFit: 3
            case .freshness: 0.8
            case .color, .formality, .cohesion: 3
            case .context: 5
            case .texture: 1
            }
        }
    }

    public struct Score: Comparable, Hashable, Sendable {
        public let total: Double
        public let dimensions: [Dimension: Double]

        public subscript(dimension: Dimension) -> Double {
            dimensions[dimension] ?? 0
        }

        public static func < (lhs: Score, rhs: Score) -> Bool {
            lhs.total < rhs.total
        }
    }

    public let context: StyleContext
    public let preferences: FitPreferences
    public let idleDays: [UUID: Int]

    private let requested: Set<Vibe>
    private let colors: Set<GarmentColor>
    private let avoided: Set<GarmentColor>
    private let favored: Set<Vibe>
    private let bounds: ClosedRange<Int>

    public init(context: StyleContext, preferences: FitPreferences, idleDays: [UUID: Int]) {
        let text = context.request?.lowercased() ?? ""
        requested = text.isEmpty ? [] : Set(Vibe.allCases.filter { Phrase.mentions($0.label, in: text) })
        colors = text.isEmpty ? [] : Set(GarmentColor.allCases.filter { Phrase.mentions($0.label, in: text) })
        avoided = text.isEmpty ? [] : Set(GarmentColor.allCases.filter { color in
            ["no ", "avoid ", "without ", "not "].contains { Phrase.mentions($0 + color.label, in: text) }
        })
        favored = context.favoredVibes
        bounds = context.formality
        self.context = context
        self.preferences = preferences
        self.idleDays = idleDays
    }

    public init(pool: CandidatePool) {
        self.init(context: pool.context, preferences: pool.preferences, idleDays: pool.idleDays)
    }

    public func score(_ pieces: [OutfitSlot: Item]) -> Score {
        var dimensions: [Dimension: Double] = [:]
        dimensions[.silhouette] = silhouette(pieces)
        dimensions[.personalFit] = personalFit(pieces)
        dimensions[.freshness] = freshness(pieces)
        dimensions[.color] = color(pieces)
        dimensions[.formality] = formality(pieces)
        dimensions[.cohesion] = cohesion(pieces)
        dimensions[.texture] = texture(pieces)
        dimensions[.context] = contextFit(pieces)
        // Summed in a fixed order: dictionary order changes per launch, and the
        // last bits of a float sum would follow it, reordering near-ties.
        let weighted = Dimension.allCases.reduce(0) { $0 + (dimensions[$1] ?? 0) * $1.weight }
        let totalWeight = Dimension.allCases.reduce(0) { $0 + $1.weight }
        return Score(total: weighted / totalWeight, dimensions: dimensions)
    }

    // MARK: Silhouette and proportion

    /// Volume balance: wide legs with a boxy or cropped top, slim with slim,
    /// oversized only when every piece commits to it. The top that shows is
    /// the layer when there is one.
    func silhouette(_ pieces: [OutfitSlot: Item]) -> Double {
        if pieces[.fullBody] != nil { return 0.9 }
        guard let top = Self.visibleTop(pieces), let bottom = pieces[.bottom],
              let topFit = top.fit, let row = Self.proportions[topFit] else { return 0.75 }
        let sub = bottom.subcategory?.lowercased() ?? ""
        if sub.contains("wide") || sub.contains("baggy") || bottom.fit == .relaxed || bottom.fit == .oversized {
            return row.wide
        }
        return bottom.fit == .slim ? row.slim : row.regular
    }

    /// Top fit (rows) against the leg of the bottoms (columns).
    private static let proportions: [GarmentFit: (slim: Double, regular: Double, wide: Double)] = [
        .slim: (slim: 1, regular: 0.9, wide: 0.55),
        .regular: (slim: 0.85, regular: 0.9, wide: 0.8),
        .relaxed: (slim: 0.6, regular: 0.85, wide: 0.95),
        .oversized: (slim: 0.35, regular: 0.6, wide: 1),
        .cropped: (slim: 0.7, regular: 0.85, wide: 1),
    ]

    // MARK: Personal fit

    func personalFit(_ pieces: [OutfitSlot: Item]) -> Double {
        Self.ordered(pieces).reduce(1) { $0 * preferences.fit(of: $1.item).factor }
    }

    /// The top you see: the layer over the top when there is one.
    static func visibleTop(_ pieces: [OutfitSlot: Item]) -> Item? {
        pieces[.layer] ?? pieces[.top]
    }

    /// Pieces in slot order, so every sum and product runs the same way each launch.
    static func ordered(_ pieces: [OutfitSlot: Item]) -> [(slot: OutfitSlot, item: Item)] {
        OutfitSlot.allCases.compactMap { slot in pieces[slot].map { (slot, $0) } }
    }

    // MARK: Freshness

    /// Favors pieces that have waited: the longest-waiting piece counts as
    /// much as the average, so one rediscovered piece lifts a look.
    func freshness(_ pieces: [OutfitSlot: Item]) -> Double {
        let values = Self.ordered(pieces).map { min(1, Double(idleDays[$0.item.id] ?? 0) / 45) }
        guard let best = values.max() else { return 0 }
        let mean = values.reduce(0, +) / Double(values.count)
        return 0.5 * best + 0.5 * mean
    }

    // MARK: Color

    /// A neutral base with at most one accent, some light–dark contrast
    /// between top and bottom, and accents that agree on warm vs cool.
    func color(_ pieces: [OutfitSlot: Item]) -> Double {
        let worn = pieces.filter { $0.key != .accessory }.values
        let dominant = worn.compactMap(\.dominantColor)
        guard !dominant.isEmpty else { return 0.75 }

        let accents = dominant.filter { !$0.isNeutral }
        let accentScore: Double = switch accents.count {
        case 0: 0.95
        case 1: 1
        case 2: Set(accents).count == 1 ? 0.85 : 0.6
        default: 0.3
        }

        var contrastScore = 1.0
        if let top = Self.visibleTop(pieces)?.dominantColor, let bottom = pieces[.bottom]?.dominantColor {
            let delta = abs(top.luminance - bottom.luminance)
            contrastScore = top == bottom ? 1 : 0.7 + 0.3 * min(1, delta / 0.25)
        }

        let temperatures = Set(accents.map(\.temperature)).subtracting([.neutral])
        let temperatureScore = temperatures.count > 1 ? 0.7 : 1

        let palette = 0.5 * accentScore + 0.3 * contrastScore + 0.2 * temperatureScore
        // One graphic or strong print gets space. A quiet base lets a jersey lead.
        let visible = [pieces[.outerwear], Self.visibleTop(pieces), pieces[.bottom], pieces[.fullBody]]
        let prints = visible.compactMap { $0?.pattern }.filter { $0 != .solid && $0 != .textured }
        let competing = prints.count > 1 && prints.contains { $0 != .stripe && $0 != .plaid }
        return palette * (competing ? 0.35 : 1)
    }

    // MARK: Formality coherence

    /// Within one step, or one deliberate high–low piece; and near the
    /// occasion's range.
    func formality(_ pieces: [OutfitSlot: Item]) -> Double {
        let levels = pieces.filter { $0.key != .accessory }.values.compactMap(\.formality)
        guard let low = levels.min(), let high = levels.max() else { return 0.8 }
        var score: Double
        switch high - low {
        case 0: score = 1
        case 1: score = 0.95
        case 2:
            // One piece out on its own (a tailored trouser with a hoodie) reads as intent.
            let outliers = levels.count(where: { $0 == low }) == 1 || levels.count(where: { $0 == high }) == 1
            score = outliers ? 0.75 : 0.5
        default: score = 0.2
        }
        let mean = Double(levels.reduce(0, +)) / Double(levels.count)
        let outside = max(0, Double(bounds.lowerBound) - mean, mean - Double(bounds.upperBound))
        score *= max(0.4, 1 - 0.25 * outside)
        return score
    }

    // MARK: Aesthetic cohesion

    private static let clusters: [Set<Vibe>] = [
        [.minimal, .classic, .tailored, .oldMoney, .prep, .smartCasual],
        [.streetwear, .y2k, .grunge, .edgy, .athleisure],
        [.workwear, .outdoor, .vintage],
        [.bohemian, .vintage],
    ]

    /// Pieces share a vibe cluster; the shoes anchor it, so their pairings count more.
    func cohesion(_ pieces: [OutfitSlot: Item]) -> Double {
        let entries = Self.ordered(pieces).filter { !$0.item.vibes.isEmpty }
        guard entries.count >= 2 else { return 0.8 }
        var total = 0.0
        var weights = 0.0
        for (index, first) in entries.enumerated() {
            for second in entries[(index + 1)...] {
                let a = Set(first.item.vibes)
                let b = Set(second.item.vibes)
                let pair: Double = if !a.isDisjoint(with: b) {
                    1
                } else if Self.clusters.contains(where: { !$0.isDisjoint(with: a) && !$0.isDisjoint(with: b) }) {
                    0.75
                } else {
                    0.35
                }
                let weight = first.slot == .shoes || second.slot == .shoes ? 1.5 : 1
                total += pair * weight
                weights += weight
            }
        }
        var score = total / weights
        if !favored.isEmpty, pieces.values.contains(where: { !favored.isDisjoint(with: $0.vibes) }) {
            score = min(1, score + 0.08)
        }
        return score
    }

    // MARK: Texture and fabric

    enum Surface: Hashable {
        case knit, denim, leather, technical, woven, linen, fleece, silk
    }

    static func surface(of item: Item) -> Surface? {
        let text = ((item.fabric ?? "") + " " + (item.subcategory ?? "")).lowercased()
        let table: [(Surface, [String])] = [
            (.denim, ["denim", "jean"]),
            (.leather, ["leather", "suede"]),
            (.technical, ["nylon", "polyester", "gore", "shell", "puffer", "down"]),
            (.fleece, ["fleece", "sherpa"]),
            (.linen, ["linen"]),
            (.silk, ["silk", "satin"]),
            (.knit, ["knit", "wool", "merino", "cashmere", "rib", "sweater", "crewneck", "cardigan", "jersey"]),
            (.woven, ["cotton", "twill", "canvas", "ripstop", "poplin", "oxford", "gabardine", "chino", "corduroy"]),
        ]
        return table.first { $0.1.contains { text.contains($0) } }?.0
    }

    /// Mixed surfaces (knit with denim with leather) beat one surface head to
    /// toe; fabric weight should suit the day.
    func texture(_ pieces: [OutfitSlot: Item]) -> Double {
        let clothes = [OutfitSlot.outerwear, .layer, .top, .bottom, .fullBody].compactMap { pieces[$0] }
        let surfaces = clothes.compactMap(Self.surface)
        var score: Double = if surfaces.count < 2 {
            0.8
        } else {
            Set(surfaces).count >= 2 ? 1 : 0.65
        }
        if let weather = context.weather {
            if weather.lowC < 12, surfaces.contains(.linen) { score *= 0.6 }
            if weather.highC > 24, clothes.contains(where: { ($0.warmth ?? 3) >= 4 }) { score *= 0.6 }
        }
        return score
    }

    // MARK: Context

    private static let dressShoes = ["oxford", "derby", "derbies", "loafer", "brogue", "monk", "heel", "pump"]
    private static let stiffFabrics = ["raw denim", "rigid", "selvedge", "leather trouser", "leather pant", "tweed"]
    private static let thirstyShoes = ["suede", "canvas", "mesh"]
    private static let weatherproof = ["waxed", "gore", "shell", "rain", "waterproof"]

    func contextFit(_ pieces: [OutfitSlot: Item]) -> Double {
        let weatherScore = context.weather.map { weatherFit(pieces, $0) } ?? 1
        return weatherScore * occasionFit(pieces) * briefFit(pieces) * (context.wantsComfort ? comfortFit(pieces) : 1)
    }

    private func occasionFit(_ pieces: [OutfitSlot: Item]) -> Double {
        guard let top = Self.visibleTop(pieces), let kind = Layering.kind(top) else { return 1 }
        let text = context.request?.lowercased() ?? ""
        let outer = pieces[.outerwear].flatMap(Layering.kind)
        if ["errands", "groceries", "grocery"].contains(where: { Phrase.mentions($0, in: text) }) {
            return pieces[.layer] != nil && outer != nil ? 0.35 : 1
        }
        if context.occasion == .school, text.isEmpty {
            if outer == .coat, (context.weather?.lowC ?? 0) >= 7 { return 0.55 }
            if kind == .hood, pieces[.layer] != nil, outer == nil { return 1 }
            return kind == .shirt ? 0.8 : 0.94
        }
        let polished = [Occasion.work, .interview, .date, .familyDinner].contains(context.occasion)
        if polished || bounds.lowerBound >= 3 {
            if kind == .hood, !Phrase.mentions("hoodie", in: text) { return 0.35 }
            if kind == .tee { return 0.78 }
            if kind == .knit, outer == .jacket { return 1 }
            return 0.95
        }
        return 1
    }

    private func briefFit(_ pieces: [OutfitSlot: Item]) -> Double {
        let clothes = pieces.filter { $0.key != .accessory }.values
        var fit = 1.0
        if !requested.isEmpty {
            let matches = clothes.count { !requested.isDisjoint(with: $0.vibes) }
            fit *= matches == 0 ? 0.4 : min(1, 0.8 + 0.1 * Double(matches))
        } else if !favored.isEmpty {
            let tagged = clothes.filter { !$0.vibes.isEmpty }
            let misses = tagged.count { favored.isDisjoint(with: $0.vibes) }
            fit *= 1 - 0.28 * Double(misses) / Double(max(1, tagged.count))
        }
        if !colors.isEmpty {
            let hits = colors.intersection(clothes.compactMap(\.dominantColor)).count
            fit *= 0.5 + 0.5 * Double(hits) / Double(colors.count)
        }
        if !avoided.isEmpty, clothes.contains(where: { !avoided.isDisjoint(with: $0.colors) }) { fit *= 0.05 }
        if context.occasion == .gym {
            if let bottom = pieces[.bottom], Self.mentions(bottom, any: ["jeans", "denim", "chino", "corduroy"]) { fit *= 0.15 }
            if let shoes = pieces[.shoes], Self.mentions(shoes, any: Self.dressShoes + ["boot", "sandal"]) { fit *= 0.15 }
        }
        if bounds.lowerBound >= 3 {
            if clothes.contains(where: { $0.pattern == .graphic || $0.pattern == .camo }) { fit *= 0.45 }
        }
        return fit
    }

    /// A relative comfort heuristic, not an insulation measurement. Apparent temperature
    /// already includes wind chill. A shell can block wind without adding much warmth.
    func weatherFit(_ pieces: [OutfitSlot: Item], _ weather: WeatherBrief) -> Double {
        let outer = pieces[.outerwear]
        let base = pieces[.fullBody] ?? pieces[.top]
        let mid = pieces[.layer]
        let low = weather.lowC
        let target: Double = low < 3 ? 8.5 : low < 7 ? 6.5 : low < 12 ? 4.8 : low < 17 ? 3.6 : low < 23 ? 2.5 : 1.5
        let sleeves = base.map { Self.mentions($0, any: ["long sleeve", "long-sleeve", "thermal"]) } ?? false
        let baseHeat = Double(base?.warmth ?? 3) + (sleeves ? 0.5 : 0)
        let inside = baseHeat + (mid.map { Double($0.warmth ?? 3) - 0.5 } ?? 0)
        let heat = inside + (outer.map { Double($0.warmth ?? 3) - 0.5 } ?? 0)
        let tolerance = low < 7 ? 1.5 : 0.9
        let miss = max(0, abs(heat - target) - tolerance)
        var score = max(0.08, 1 - miss * 0.32)
        if low >= 7, mid != nil, outer != nil, base.flatMap(Layering.kind) != .base { score *= 0.45 }
        if low < 7, outer == nil { score *= 0.65 }
        if low < 8, mid == nil, baseHeat < 4 { score *= 0.85 }
        if weather.highC >= 18, baseHeat > 3 { score *= 0.65 }
        if weather.highC >= 24, baseHeat > 2.5 { score *= 0.6 }
        if weather.windy, outer == nil { score *= 0.75 }
        return weather.wet ? score * Self.rainFit(outer, shoes: pieces[.shoes]) : score
    }

    private static func rainFit(_ outer: Item?, shoes: Item?) -> Double {
        var score = outer == nil ? 0.6 : 1.0
        if let outer, !mentions(outer, any: weatherproof), (outer.warmth ?? 3) <= 3 { score *= 0.8 }
        if let outer, mentions(outer, any: ["suede", "nubuck"]) { score *= 0.2 }
        if let shoes, mentions(shoes, any: thirstyShoes) { score *= 0.45 }
        return score
    }

    /// "Long day on my feet": no dress shoes, nothing stiff.
    private func comfortFit(_ pieces: [OutfitSlot: Item]) -> Double {
        var score = 1.0
        if let shoes = pieces[.shoes], Self.mentions(shoes, any: Self.dressShoes) || (shoes.formality ?? 0) >= 4 {
            score *= 0.6
        }
        if pieces.values.contains(where: { Self.mentions($0, any: Self.stiffFabrics) }) {
            score *= 0.85
        }
        return score
    }

    static func mentions(_ item: Item, any words: [String]) -> Bool {
        let text = ((item.fabric ?? "") + " " + (item.subcategory ?? "") + " " + item.name).lowercased()
        return words.contains { text.contains($0) }
    }
}
