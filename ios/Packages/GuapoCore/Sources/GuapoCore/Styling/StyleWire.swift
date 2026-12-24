import Foundation

// Wire types for the `style` and `fit-check` Edge Functions. The contract is
// docs/STYLIST_API.md; the server validates the same rules with zod.

/// A piece as the stylist model sees it: a short ref instead of the UUID.
public struct CandidateWire: Codable, Hashable, Sendable {
    public let ref: String
    public let slot: OutfitSlot
    public let name: String
    public let subcategory: String?
    public let colors: [GarmentColor]
    public let pattern: GarmentPattern?
    public let formality: Int?
    public let warmth: Int?
    public let fit: GarmentFit?
    public let vibes: [Vibe]
    public let fabric: String?
    public let fitNotes: String?
    public let idleDays: Int

    /// `slot` defaults to the category's: pass the pool's when a mid layer may
    /// go over a top (see `Layering`).
    public init(ref: String, item: Item, idleDays: Int, slot: OutfitSlot? = nil) {
        self.ref = ref
        self.slot = slot ?? item.category.slot
        name = item.name.clipped(to: 60)
        subcategory = item.subcategory.map { $0.clipped(to: 40) }
        colors = Array(item.colors.prefix(3))
        pattern = item.pattern
        formality = item.formality
        warmth = item.warmth
        fit = item.fit
        vibes = Array(item.vibes.prefix(3))
        fabric = item.fabric.map { $0.clipped(to: 40) }
        fitNotes = item.fitNotes.flatMap { notes in
            let trimmed = notes.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed.clipped(to: 300)
        }
        self.idleDays = max(0, idleDays)
    }

    enum CodingKeys: String, CodingKey {
        case ref, slot, name, subcategory, colors, pattern, formality, warmth, fit
        case vibes = "vibe"
        case fabric
        case fitNotes = "fit_notes"
        case idleDays = "idle_days"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(ref, forKey: .ref)
        try c.encode(slot, forKey: .slot)
        try c.encode(name, forKey: .name)
        try c.encode(subcategory, forKey: .subcategory)
        try c.encode(colors, forKey: .colors)
        try c.encode(pattern, forKey: .pattern)
        try c.encode(formality, forKey: .formality)
        try c.encode(warmth, forKey: .warmth)
        try c.encode(fit, forKey: .fit)
        try c.encode(vibes, forKey: .vibes)
        try c.encode(fabric, forKey: .fabric)
        try c.encode(fitNotes, forKey: .fitNotes)
        try c.encode(idleDays, forKey: .idleDays)
    }
}

public struct ProfileWire: Codable, Hashable, Sendable {
    public let heightCm: Int?
    public let notes: [String]

    public init(_ profile: FitProfile) {
        // The stylist rejects a height outside the profile's range; unknown is fine.
        heightCm = profile.heightCm.flatMap { FitProfile.heightRange.contains($0) ? $0 : nil }
        notes = profile.notes
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).clipped(to: 120) }
            .filter { !$0.isEmpty }
            .prefix(FitProfile.maxNotes)
            .map(\.self)
    }

    enum CodingKeys: String, CodingKey {
        case heightCm = "height_cm"
        case notes
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(heightCm, forKey: .heightCm)
        try c.encode(notes, forKey: .notes)
    }
}

public struct ImageWire: Codable, Hashable, Sendable {
    public let mimeType: String
    public let data: String

    public init(jpeg: Data) {
        mimeType = "image/jpeg"
        data = jpeg.base64EncodedString()
    }

    enum CodingKeys: String, CodingKey {
        case mimeType = "mime_type"
        case data
    }
}

public struct FormalityBounds: Codable, Hashable, Sendable {
    public let min: Int
    public let max: Int

    public init(_ range: ClosedRange<Int>) {
        min = range.lowerBound
        max = range.upperBound
    }

    public var range: ClosedRange<Int>? {
        (1...5).contains(min) && (1...5).contains(max) && min <= max ? min...max : nil
    }
}

/// The forecast as it goes to the stylist and onto a saved outfit.
public struct WeatherWire: Codable, Hashable, Sendable {
    public let summary: String
    public let lowC: Double
    public let highC: Double
    public let wet: Bool
    public let windy: Bool

    public init(_ brief: WeatherBrief) {
        summary = brief.summary.clipped(to: 120)
        lowC = (brief.lowC * 10).rounded() / 10
        highC = (brief.highC * 10).rounded() / 10
        wet = brief.wet
        windy = brief.windy
    }

    enum CodingKeys: String, CodingKey {
        case summary
        case lowC = "low_c"
        case highC = "high_c"
        case wet, windy
    }
}

// MARK: - style

public struct StyleRequest: Encodable, Sendable {
    public enum Mode: String, Codable, Sendable {
        case outfits, inspo
    }

    public struct Context: Encodable, Sendable {
        public let occasion: Occasion
        public let request: String?
        public let formality: FormalityBounds
        public let comfort: Bool
        public let rediscover: Bool
        public let pinned: String?
        public let weather: WeatherWire?

        public func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(occasion, forKey: .occasion)
            try c.encode(request, forKey: .request)
            try c.encode(formality, forKey: .formality)
            try c.encode(comfort, forKey: .comfort)
            try c.encode(rediscover, forKey: .rediscover)
            try c.encode(pinned, forKey: .pinned)
            try c.encode(weather, forKey: .weather)
        }

        enum CodingKeys: String, CodingKey {
            case occasion, request, formality, comfort, rediscover, pinned, weather
        }
    }

    public static let maxCandidates = 200

    public let mode: Mode
    public let count: Int
    public let context: Context
    public let profile: ProfileWire
    public let candidates: [CandidateWire]
    public let image: ImageWire?
    /// Ref → piece, to read the answer. Not sent.
    public let refs: [String: UUID]
    /// What the request was built from. Not sent: demo mode styles from it.
    public let styleContext: StyleContext

    /// Candidates come from the pool, which already applied the hard filters.
    /// A very large closet is trimmed per slot to the longest-waiting pieces,
    /// always keeping the pinned one.
    public init(mode: Mode, count: Int, pool: CandidatePool, profile: FitProfile, image: Data? = nil) {
        self.mode = mode
        self.count = mode == .inspo ? 1 : min(5, max(1, count))
        var chosen = pool.allCandidates
        if chosen.count > Self.maxCandidates {
            let share = Self.maxCandidates / OutfitSlot.allCases.count
            var trimmed = OutfitSlot.allCases.flatMap { Array(pool.candidates(for: $0).prefix(share)) }
            if let pinned = pool.item(pool.context.pinned), !trimmed.contains(pinned) {
                trimmed.removeLast()
                trimmed.append(pinned)
            }
            chosen = trimmed
        }
        var refs: [String: UUID] = [:]
        var wires: [CandidateWire] = []
        for (index, item) in chosen.enumerated() {
            let ref = "c\(index + 1)"
            refs[ref] = item.id
            wires.append(CandidateWire(ref: ref, item: item, idleDays: pool.idleDays(item), slot: pool.slot(of: item)))
        }
        self.refs = refs
        candidates = wires
        styleContext = pool.context
        let pinnedRef = refs.first { $0.value == pool.context.pinned }?.key
        context = Context(
            occasion: pool.context.occasion,
            request: pool.context.request,
            formality: FormalityBounds(pool.context.formality),
            comfort: pool.context.wantsComfort,
            rediscover: pool.context.rediscover && mode == .outfits,
            pinned: pinnedRef,
            weather: pool.context.weather.map(WeatherWire.init)
        )
        self.profile = ProfileWire(profile)
        self.image = image.map(ImageWire.init(jpeg:))
    }

    enum CodingKeys: String, CodingKey {
        case mode, count, context, profile, candidates, image
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(mode, forKey: .mode)
        try c.encode(count, forKey: .count)
        try c.encode(context, forKey: .context)
        try c.encode(profile, forKey: .profile)
        try c.encode(candidates, forKey: .candidates)
        try c.encode(image, forKey: .image)
    }
}

public struct StyleResponse: Decodable, Hashable, Sendable {
    public struct Outfit: Decodable, Hashable, Sendable {
        public let pieces: [String: String]
        public let name: String
        public let reason: String

        public init(pieces: [String: String], name: String, reason: String) {
            self.pieces = pieces
            self.name = name
            self.reason = reason
        }
    }

    public struct ReadAs: Decodable, Hashable, Sendable {
        public let formality: FormalityBounds?
        public let vibes: [Vibe]

        public init(formality: FormalityBounds?, vibes: [Vibe]) {
            self.formality = formality
            self.vibes = vibes
        }

        enum CodingKeys: String, CodingKey {
            case formality
            case vibes = "vibe"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            formality = try c.decodeIfPresent(FormalityBounds.self, forKey: .formality)
            // A vibe this build doesn't know yet is skipped, not an error.
            let raw = try c.decodeIfPresent([String].self, forKey: .vibes) ?? []
            vibes = raw.compactMap(Vibe.init(rawValue:))
        }
    }

    public struct Missing: Decodable, Hashable, Sendable {
        public let slot: OutfitSlot?
        public let description: String

        public init(slot: OutfitSlot?, description: String) {
            self.slot = slot
            self.description = description
        }

        enum CodingKeys: String, CodingKey {
            case slot, description
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decodeIfPresent(String.self, forKey: .slot).flatMap(OutfitSlot.init(rawValue:))
            description = try c.decode(String.self, forKey: .description)
        }
    }

    public let outfits: [Outfit]
    public let readAs: ReadAs?
    public let missing: [Missing]
    public let model: String?

    public init(outfits: [Outfit], readAs: ReadAs? = nil, missing: [Missing] = [], model: String? = nil) {
        self.outfits = outfits
        self.readAs = readAs
        self.missing = missing
        self.model = model
    }

    enum CodingKeys: String, CodingKey {
        case outfits
        case readAs = "read_as"
        case missing, model
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        outfits = try c.decode([Outfit].self, forKey: .outfits)
        readAs = try c.decodeIfPresent(ReadAs.self, forKey: .readAs)
        missing = try c.decodeIfPresent([Missing].self, forKey: .missing) ?? []
        model = try c.decodeIfPresent(String.self, forKey: .model)
    }
}

/// A look ready for the Today screen: pieces, name, reason and where it came from.
public struct StyledLook: Codable, Hashable, Sendable {
    public enum Source: String, Codable, Sendable {
        /// Built by the stylist model, checked and scored on the phone.
        case stylist
        /// Built on the phone (offline, demo, or the model was unavailable).
        case local
    }

    public var look: Look
    public var name: String
    public var reason: String
    public var source: Source
    public var score: Double

    public init(look: Look, name: String, reason: String, source: Source, score: Double) {
        self.look = look
        self.name = name
        self.reason = reason
        self.source = source
        self.score = score
    }
}

extension StyleRequest {
    /// The model's outfits as looks: refs mapped back to pieces, anything that
    /// fails the checks dropped, then reranked by the rubric. The model's own
    /// order is a small tiebreaker, since it saw things the rubric can't
    /// (your request in plain words, an inspo photo).
    public func looks(from response: StyleResponse, stylist: LocalStylist) -> [StyledLook] {
        var seen = Set<Look>()
        var looks: [StyledLook] = []
        for (rank, outfit) in response.outfits.enumerated() {
            var pieces: [OutfitSlot: UUID] = [:]
            var readable = true
            for (key, ref) in outfit.pieces {
                // A known slot, a ref we sent, and no piece used twice.
                guard let slot = OutfitSlot(rawValue: key), let id = refs[ref], !pieces.values.contains(id) else {
                    readable = false
                    break
                }
                pieces[slot] = id
            }
            let problems = stylist.problems(with: pieces).filter { problem in
                // An inspo match only has to make sense as an outfit.
                mode == .outfits || problem != .noShoes
            }
            let name = outfit.name.trimmingCharacters(in: .whitespacesAndNewlines)
            let reason = outfit.reason.trimmingCharacters(in: .whitespacesAndNewlines)
            guard readable, problems.isEmpty, !name.isEmpty, !reason.isEmpty else { continue }
            // Only a look that's kept counts as seen, so a later good copy isn't lost.
            let look = Look(pieces)
            guard seen.insert(look).inserted else { continue }
            let rankBonus = 0.005 * Double(response.outfits.count - rank)
            looks.append(StyledLook(
                look: look,
                name: name.clipped(to: 40),
                reason: reason.clipped(to: 160),
                source: .stylist,
                score: stylist.score(look).total + rankBonus
            ))
        }
        return mode == .inspo ? looks : looks.sorted { $0.score > $1.score }
    }
}
