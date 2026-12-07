import Foundation

// Smaller rows and payloads that travel between the app and Supabase.

/// Where an item's photos live in the private `closet` bucket.
///
/// Paths always start with the owner's id in lowercase: storage policies and
/// the `items_paths_in_owner_folder` CHECK compare against Postgres's
/// `uuid::text`, which is lowercase, while Swift's `uuidString` is uppercase.
public enum StoragePath {
    public static let bucket = "closet"

    public static func itemFolder(owner: UUID, item: UUID) -> String {
        "\(owner.lowercasedString)/items/\(item.lowercasedString)"
    }

    public static func original(owner: UUID, item: UUID) -> String {
        itemFolder(owner: owner, item: item) + "/original.jpg"
    }

    public static func cutout(owner: UUID, item: UUID) -> String {
        itemFolder(owner: owner, item: item) + "/cutout.png"
    }
}

extension UUID {
    /// The form Postgres prints (`uuid::text`).
    public var lowercasedString: String { uuidString.lowercased() }
}

/// How often and how recently an item was worn (`public.item_wear_stats`).
public struct WearStats: Codable, Hashable, Sendable {
    public let itemID: UUID
    public var wearCount: Int
    public var lastWornOn: CalendarDay?

    public init(itemID: UUID, wearCount: Int, lastWornOn: CalendarDay?) {
        self.itemID = itemID
        self.wearCount = wearCount
        self.lastWornOn = lastWornOn
    }

    enum CodingKeys: String, CodingKey {
        case itemID = "item_id"
        case wearCount = "wear_count"
        case lastWornOn = "last_worn_on"
    }

    /// Stats after wearing the item on `day` (used for optimistic updates).
    public func recordingWear(on day: CalendarDay) -> WearStats {
        WearStats(itemID: itemID, wearCount: wearCount + 1, lastWornOn: max(lastWornOn ?? day, day))
    }
}

/// A row of `public.wear_log`, as returned by `log_wear`.
public struct WearLogEntry: Codable, Hashable, Sendable {
    public let id: UUID
    public let wornOn: CalendarDay
    public let outfitID: UUID?
    public let itemIDs: [UUID]

    public init(id: UUID, wornOn: CalendarDay, outfitID: UUID?, itemIDs: [UUID]) {
        self.id = id
        self.wornOn = wornOn
        self.outfitID = outfitID
        self.itemIDs = itemIDs
    }

    enum CodingKeys: String, CodingKey {
        case id
        case wornOn = "worn_on"
        case outfitID = "outfit_id"
        case itemIDs = "item_ids"
    }
}

/// Parameters for the `log_wear` RPC.
public struct LogWearParams: Encodable, Sendable {
    public let itemIDs: [UUID]
    public let wornOn: CalendarDay
    public let occasion: String?

    public init(itemIDs: [UUID], wornOn: CalendarDay, occasion: String? = nil) {
        self.itemIDs = itemIDs
        self.wornOn = wornOn
        self.occasion = occasion
    }

    enum CodingKeys: String, CodingKey {
        case itemIDs = "p_item_ids"
        case wornOn = "p_worn_on"
        case occasion = "p_occasion"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(itemIDs.map(\.lowercasedString), forKey: .itemIDs)
        try c.encode(wornOn, forKey: .wornOn)
        try c.encode(occasion, forKey: .occasion)
    }
}

/// Your body notes that shape every outfit (`public.fit_profile`).
public struct FitProfile: Codable, Hashable, Sendable {
    public var heightCm: Int?
    /// e.g. "long torso", "prefer relaxed tops"
    public var notes: [String]
    /// v2 try-on base photos.
    public var basePhotoPaths: [String]

    public static let empty = FitProfile(heightCm: nil, notes: [], basePhotoPaths: [])
    public static let heightRange = 100...250
    public static let maxNotes = 40

    public init(heightCm: Int?, notes: [String], basePhotoPaths: [String] = []) {
        self.heightCm = heightCm
        self.notes = notes
        self.basePhotoPaths = basePhotoPaths
    }

    enum CodingKeys: String, CodingKey {
        case heightCm = "height_cm"
        case notes
        case basePhotoPaths = "base_photo_paths"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        heightCm = try c.decodeIfPresent(Int.self, forKey: .heightCm)
        notes = try c.decodeIfPresent([String].self, forKey: .notes) ?? []
        basePhotoPaths = try c.decodeIfPresent([String].self, forKey: .basePhotoPaths) ?? []
    }
}

/// Upsert body for the signed-in user's profile row. Leaves try-on photos alone.
public struct FitProfileUpsert: Encodable, Sendable {
    public let ownerID: UUID
    public let heightCm: Int?
    public let notes: [String]

    public init(ownerID: UUID, profile: FitProfile) {
        self.ownerID = ownerID
        heightCm = profile.heightCm
        notes = profile.notes
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    enum CodingKeys: String, CodingKey {
        case ownerID = "owner_id"
        case heightCm = "height_cm"
        case notes
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(ownerID.lowercasedString, forKey: .ownerID)
        try c.encode(heightCm, forKey: .heightCm)
        try c.encode(notes, forKey: .notes)
    }
}
