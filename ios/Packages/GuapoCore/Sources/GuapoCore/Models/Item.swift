import Foundation

/// One photographed garment: a row in `public.items`.
///
/// Swift note: `struct` is a value type, copied on assignment like a Python
/// tuple or frozen dataclass, but with `var` fields you can still mutate a
/// local copy. Most model types in Swift are structs; `class` is reserved for
/// shared, identity-bearing objects (see the app's @Observable stores).
public struct Item: Identifiable, Hashable, Sendable {
    public let id: UUID
    public var createdAt: Date
    public var imagePath: String
    public var cutoutPath: String

    public var name: String
    public var category: GarmentCategory
    public var subcategory: String?
    /// Dominant first, 1–3.
    public var colors: [GarmentColor]
    public var pattern: GarmentPattern?
    public var formality: Int?
    public var seasons: [Season]
    public var warmth: Int?
    public var fit: GarmentFit?
    public var vibes: [Vibe]
    public var fabric: String?
    public var brand: String?
    public var fitNotes: String?
    public var status: ItemStatus
    /// Shoes only: the photo shows one shoe, so the flat lay draws an offset pair.
    public var singleShoe: Bool

    public init(
        id: UUID = UUID(),
        createdAt: Date = .now,
        imagePath: String,
        cutoutPath: String,
        name: String,
        category: GarmentCategory,
        subcategory: String? = nil,
        colors: [GarmentColor],
        pattern: GarmentPattern? = nil,
        formality: Int? = nil,
        seasons: [Season] = [],
        warmth: Int? = nil,
        fit: GarmentFit? = nil,
        vibes: [Vibe] = [],
        fabric: String? = nil,
        brand: String? = nil,
        fitNotes: String? = nil,
        status: ItemStatus = .available,
        singleShoe: Bool = false
    ) {
        self.id = id
        self.createdAt = createdAt
        self.imagePath = imagePath
        self.cutoutPath = cutoutPath
        self.name = name
        self.category = category
        self.subcategory = subcategory
        self.colors = colors
        self.pattern = pattern
        self.formality = formality
        self.seasons = seasons
        self.warmth = warmth
        self.fit = fit
        self.vibes = vibes
        self.fabric = fabric
        self.brand = brand
        self.fitNotes = fitNotes
        self.status = status
        self.singleShoe = singleShoe
    }

    public var isAvailable: Bool { status == .available }
    public var dominantColor: GarmentColor? { colors.first }
}

// MARK: - Wire format (PostgREST JSON, snake_case)

extension Item: Codable {
    enum CodingKeys: String, CodingKey {
        case id
        case createdAt = "created_at"
        case imagePath = "image_path"
        case cutoutPath = "cutout_path"
        case name, category, subcategory, colors, pattern, formality, seasons, warmth, fit
        case vibes = "vibe"
        case fabric, brand
        case fitNotes = "fit_notes"
        case status
        case singleShoe = "single_shoe"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(UUID.self, forKey: .id)
        createdAt = try c.decodeIfPresent(Date.self, forKey: .createdAt) ?? .now
        imagePath = try c.decode(String.self, forKey: .imagePath)
        cutoutPath = try c.decode(String.self, forKey: .cutoutPath)
        name = try c.decode(String.self, forKey: .name)
        category = try c.decode(GarmentCategory.self, forKey: .category)
        subcategory = try c.decodeIfPresent(String.self, forKey: .subcategory)
        // Unknown values (a newer taxonomy on the server) are dropped rather than failing the whole closet.
        colors = try c.decodeLossyArray(of: GarmentColor.self, forKey: .colors)
        pattern = try c.decodeLossyValue(of: GarmentPattern.self, forKey: .pattern)
        formality = try c.decodeIfPresent(Int.self, forKey: .formality)
        seasons = try c.decodeLossyArray(of: Season.self, forKey: .seasons)
        warmth = try c.decodeIfPresent(Int.self, forKey: .warmth)
        fit = try c.decodeLossyValue(of: GarmentFit.self, forKey: .fit)
        vibes = try c.decodeLossyArray(of: Vibe.self, forKey: .vibes)
        fabric = try c.decodeIfPresent(String.self, forKey: .fabric)
        brand = try c.decodeIfPresent(String.self, forKey: .brand)
        fitNotes = try c.decodeIfPresent(String.self, forKey: .fitNotes)
        status = try c.decodeLossyValue(of: ItemStatus.self, forKey: .status) ?? .available
        singleShoe = try c.decodeIfPresent(Bool.self, forKey: .singleShoe) ?? false
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(createdAt, forKey: .createdAt)
        try c.encode(imagePath, forKey: .imagePath)
        try c.encode(cutoutPath, forKey: .cutoutPath)
        try encodeDescriptiveFields(into: &c)
    }

    /// Everything the user can edit. Optionals encode as explicit `null` so an
    /// update can clear a field (synthesized Codable would omit them instead).
    func encodeDescriptiveFields(into c: inout KeyedEncodingContainer<CodingKeys>) throws {
        try c.encode(name, forKey: .name)
        try c.encode(category, forKey: .category)
        try c.encode(subcategory, forKey: .subcategory)
        try c.encode(colors, forKey: .colors)
        try c.encode(pattern, forKey: .pattern)
        try c.encode(formality, forKey: .formality)
        try c.encode(seasons, forKey: .seasons)
        try c.encode(warmth, forKey: .warmth)
        try c.encode(fit, forKey: .fit)
        try c.encode(vibes, forKey: .vibes)
        try c.encode(fabric, forKey: .fabric)
        try c.encode(brand, forKey: .brand)
        try c.encode(fitNotes, forKey: .fitNotes)
        try c.encode(status, forKey: .status)
        try c.encode(singleShoe, forKey: .singleShoe)
    }
}

/// Body for `insert into items`: the item plus the tagger's untouched suggestion.
/// `created_at` and `owner_id` are left to database defaults.
public struct ItemInsert: Encodable, Sendable {
    public let item: Item
    public let aiTags: ItemTags?

    public init(item: Item, aiTags: ItemTags?) {
        self.item = item
        self.aiTags = aiTags
    }

    private enum ExtraKeys: String, CodingKey {
        case aiTags = "ai_tags"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Item.CodingKeys.self)
        try c.encode(item.id, forKey: .id)
        try c.encode(item.imagePath, forKey: .imagePath)
        try c.encode(item.cutoutPath, forKey: .cutoutPath)
        try item.encodeDescriptiveFields(into: &c)
        var extra = encoder.container(keyedBy: ExtraKeys.self)
        try extra.encode(aiTags, forKey: .aiTags)
    }
}

/// Body for `update items set … where id = …`: only user-editable columns.
public struct ItemUpdate: Encodable, Sendable {
    public let item: Item

    public init(_ item: Item) {
        self.item = item
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Item.CodingKeys.self)
        try item.encodeDescriptiveFields(into: &c)
    }
}

/// Body for a status-only change (laundry day), so it can't clobber other edits.
public struct ItemStatusUpdate: Encodable, Sendable {
    public let status: ItemStatus

    public init(_ status: ItemStatus) {
        self.status = status
    }
}

// MARK: - Lossy decoding helpers

extension KeyedDecodingContainer {
    /// Decodes a `[String]` and keeps only values the enum knows.
    func decodeLossyArray<T: RawRepresentable>(of _: T.Type, forKey key: Key) throws -> [T]
        where T.RawValue == String
    {
        let raw = try decodeIfPresent([String].self, forKey: key) ?? []
        return raw.compactMap(T.init(rawValue:))
    }

    /// Decodes an optional string, mapping unknown values to nil.
    func decodeLossyValue<T: RawRepresentable>(of _: T.Type, forKey key: Key) throws -> T?
        where T.RawValue == String
    {
        try decodeIfPresent(String.self, forKey: key).flatMap(T.init(rawValue:))
    }
}
