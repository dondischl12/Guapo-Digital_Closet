import Foundation

// The mirror-photo fit check: wire types for the `fit-check` Edge Function
// (docs/STYLIST_API.md), the result the app shows, and the row it saves.
// The photo itself is never stored.

public enum FitVerdict: String, Codable, CaseIterable, Sendable {
    case works, adjust, skip

    public var label: String {
        switch self {
        case .works: "Works"
        case .adjust: "Small fix"
        case .skip: "Rethink it"
        }
    }
}

/// One numbered pin on the photo.
public struct FitPoint: Codable, Hashable, Sendable, Identifiable {
    public enum Kind: String, Codable, Sendable {
        case issue, works
    }

    /// 1-based, the number drawn on the pin.
    public let number: Int
    /// 0–1 from the photo's top-left corner.
    public let x: Double
    public let y: Double
    public let kind: Kind
    public let title: String
    public let detail: String
    /// What to change. Only issues have one.
    public let fix: String?
    /// The piece it's about, when it's about one.
    public let itemID: UUID?

    public var id: Int { number }

    public init(
        number: Int,
        x: Double,
        y: Double,
        kind: Kind,
        title: String,
        detail: String,
        fix: String?,
        itemID: UUID?
    ) {
        self.number = number
        self.x = min(1, max(0, x.isFinite ? x : 0.5))
        self.y = min(1, max(0, y.isFinite ? y : 0.5))
        self.kind = kind
        self.title = title
        self.detail = detail
        self.fix = kind == .issue ? fix : nil
        self.itemID = itemID
    }

    enum CodingKeys: String, CodingKey {
        case number, x, y, kind, title, detail, fix
        case itemID = "item_id"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(number, forKey: .number)
        try c.encode(x, forKey: .x)
        try c.encode(y, forKey: .y)
        try c.encode(kind, forKey: .kind)
        try c.encode(title, forKey: .title)
        try c.encode(detail, forKey: .detail)
        try c.encode(fix, forKey: .fix)
        try c.encode(itemID?.lowercasedString, forKey: .itemID)
    }
}

/// A note the check thinks is worth keeping, on a piece or on your profile.
public struct FitNoteSuggestion: Hashable, Sendable, Identifiable {
    /// Nil means it belongs on your fit profile.
    public let itemID: UUID?
    public let note: String

    public var id: String { (itemID?.uuidString ?? "profile") + note }

    public init(itemID: UUID?, note: String) {
        self.itemID = itemID
        self.note = note
    }
}

/// What the fit check screen shows.
public struct FitCheckResult: Hashable, Sendable {
    public let verdict: FitVerdict
    public let headline: String
    public let points: [FitPoint]
    public let notes: [FitNoteSuggestion]
    public let occasion: Occasion?
    public let itemIDs: [UUID]

    public init(
        verdict: FitVerdict,
        headline: String,
        points: [FitPoint],
        notes: [FitNoteSuggestion],
        occasion: Occasion?,
        itemIDs: [UUID]
    ) {
        self.verdict = verdict
        self.headline = headline
        self.points = points
        self.notes = notes
        self.occasion = occasion
        self.itemIDs = itemIDs
    }

    public var issues: [FitPoint] { points.filter { $0.kind == .issue } }
}

// MARK: - Wire

public struct FitCheckRequest: Encodable, Sendable {
    public static let maxPieces = 8

    public let image: ImageWire
    public let pieces: [CandidateWire]
    public let profile: ProfileWire
    public let occasion: Occasion?
    /// Ref → piece, to read the answer. Not sent.
    public let refs: [String: UUID]

    public init(photo: Data, pieces: [Item], idleDays: (Item) -> Int = { _ in 0 }, profile: FitProfile, occasion: Occasion?) {
        image = ImageWire(jpeg: photo)
        var refs: [String: UUID] = [:]
        var wires: [CandidateWire] = []
        for (index, item) in pieces.prefix(Self.maxPieces).enumerated() {
            let ref = "c\(index + 1)"
            refs[ref] = item.id
            wires.append(CandidateWire(ref: ref, item: item, idleDays: idleDays(item)))
        }
        self.refs = refs
        self.pieces = wires
        self.profile = ProfileWire(profile)
        self.occasion = occasion
    }

    enum CodingKeys: String, CodingKey {
        case image, pieces, profile, occasion
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(image, forKey: .image)
        try c.encode(pieces, forKey: .pieces)
        try c.encode(profile, forKey: .profile)
        try c.encode(occasion, forKey: .occasion)
    }

    /// The answer with refs mapped back to pieces. Points and notes that don't
    /// make sense are dropped rather than failing the whole check.
    public func result(from response: FitCheckResponse) -> FitCheckResult {
        let readable = response.points.filter { point in
            !Self.clean(point.title, limit: 60).isEmpty && !Self.clean(point.detail, limit: 200).isEmpty
        }
        // Numbered after the drops so pins always read 1, 2, 3…
        let numbered = readable.prefix(5).enumerated().map { index, point in
            FitPoint(
                number: index + 1,
                x: point.x,
                y: point.y,
                kind: point.kind,
                title: Self.clean(point.title, limit: 60),
                detail: Self.clean(point.detail, limit: 200),
                fix: point.fix.map { Self.clean($0, limit: 160) }.flatMap { $0.isEmpty ? nil : $0 },
                itemID: point.ref.flatMap { refs[$0] }
            )
        }
        let notes = response.fitNotes.prefix(3).compactMap { note -> FitNoteSuggestion? in
            let text = Self.clean(note.note, limit: 120)
            guard !text.isEmpty else { return nil }
            // A ref we didn't send is dropped, not moved onto the profile.
            if let ref = note.ref {
                guard let id = refs[ref] else { return nil }
                return FitNoteSuggestion(itemID: id, note: text)
            }
            return FitNoteSuggestion(itemID: nil, note: text)
        }
        let headline = Self.clean(response.headline, limit: 80)
        return FitCheckResult(
            verdict: response.verdict,
            headline: headline.isEmpty ? response.verdict.label : headline,
            points: numbered,
            notes: notes,
            occasion: occasion,
            itemIDs: pieces.compactMap { refs[$0.ref] }
        )
    }

    static func clean(_ text: String, limit: Int) -> String {
        String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(limit))
    }
}

public struct FitCheckResponse: Decodable, Hashable, Sendable {
    public struct Point: Decodable, Hashable, Sendable {
        public let x: Double
        public let y: Double
        public let kind: FitPoint.Kind
        public let title: String
        public let detail: String
        public let fix: String?
        public let ref: String?

        public init(x: Double, y: Double, kind: FitPoint.Kind, title: String, detail: String, fix: String?, ref: String?) {
            self.x = x
            self.y = y
            self.kind = kind
            self.title = title
            self.detail = detail
            self.fix = fix
            self.ref = ref
        }
    }

    public struct Note: Decodable, Hashable, Sendable {
        public let ref: String?
        public let note: String

        public init(ref: String?, note: String) {
            self.ref = ref
            self.note = note
        }
    }

    public let verdict: FitVerdict
    public let headline: String
    public let points: [Point]
    public let fitNotes: [Note]
    public let model: String?

    public init(verdict: FitVerdict, headline: String, points: [Point], fitNotes: [Note] = [], model: String? = nil) {
        self.verdict = verdict
        self.headline = headline
        self.points = points
        self.fitNotes = fitNotes
        self.model = model
    }

    enum CodingKeys: String, CodingKey {
        case verdict, headline, points
        case fitNotes = "fit_notes"
        case model
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        verdict = try c.decode(FitVerdict.self, forKey: .verdict)
        headline = try c.decode(String.self, forKey: .headline)
        points = try c.decode([Point].self, forKey: .points)
        fitNotes = try c.decodeIfPresent([Note].self, forKey: .fitNotes) ?? []
        model = try c.decodeIfPresent(String.self, forKey: .model)
    }
}

// MARK: - Saved checks

/// Insert body for `public.fit_checks`. No photo: it never leaves the check.
public struct FitCheckInsert: Encodable, Sendable {
    public let ownerID: UUID
    public let result: FitCheckResult

    public init(ownerID: UUID, result: FitCheckResult) {
        self.ownerID = ownerID
        self.result = result
    }

    enum CodingKeys: String, CodingKey {
        case ownerID = "owner_id"
        case itemIDs = "item_ids"
        case verdict, headline, points, occasion
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(ownerID.lowercasedString, forKey: .ownerID)
        try c.encode(result.itemIDs.map(\.lowercasedString), forKey: .itemIDs)
        try c.encode(result.verdict, forKey: .verdict)
        try c.encode(result.headline, forKey: .headline)
        try c.encode(result.points, forKey: .points)
        try c.encode(result.occasion, forKey: .occasion)
    }
}
