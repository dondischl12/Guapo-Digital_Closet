import Foundation

/// What the `tag-item` Edge Function returns for one garment. The server has
/// already validated it against taxonomy.json with zod; decoding here is still
/// lenient so a newer server vocabulary degrades gracefully.
public struct ItemTags: Hashable, Sendable {
    public var name: String
    public var category: GarmentCategory
    public var subcategory: String
    public var colors: [GarmentColor]
    public var pattern: GarmentPattern?
    public var formality: Int
    public var seasons: [Season]
    public var warmth: Int
    public var fit: GarmentFit?
    public var vibes: [Vibe]
    public var fabric: String
    public var brand: String?
    /// Which edge of the photo the piece's top faces; nil from an older server.
    public var topEdge: PhotoEdge?

    public init(
        name: String,
        category: GarmentCategory,
        subcategory: String,
        colors: [GarmentColor],
        pattern: GarmentPattern?,
        formality: Int,
        seasons: [Season],
        warmth: Int,
        fit: GarmentFit?,
        vibes: [Vibe],
        fabric: String,
        brand: String?,
        topEdge: PhotoEdge? = nil
    ) {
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
        self.topEdge = topEdge
    }
}

/// An edge of a photo. Pieces are often shot lying sideways on a bed; the
/// tagger says which edge the piece's top (neckline, waistband) faces, so the
/// cutout can be turned upright.
public enum PhotoEdge: String, Codable, Sendable, CaseIterable {
    case top, right, bottom, left

    /// Clockwise quarter turns that bring this edge to the top.
    public var quarterTurnsToUpright: Int {
        switch self {
        case .top: 0
        case .right: 3
        case .bottom: 2
        case .left: 1
        }
    }
}

extension ItemTags: Codable {
    enum CodingKeys: String, CodingKey {
        case name, category, subcategory, colors, pattern, formality, seasons, warmth, fit
        case vibes = "vibe"
        case fabric, brand
        case topEdge = "top_edge"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        category = try c.decode(GarmentCategory.self, forKey: .category)
        subcategory = try c.decodeIfPresent(String.self, forKey: .subcategory) ?? ""
        colors = try c.decodeLossyArray(of: GarmentColor.self, forKey: .colors)
        pattern = try c.decodeLossyValue(of: GarmentPattern.self, forKey: .pattern)
        formality = try c.decodeIfPresent(Int.self, forKey: .formality) ?? 2
        seasons = try c.decodeLossyArray(of: Season.self, forKey: .seasons)
        warmth = try c.decodeIfPresent(Int.self, forKey: .warmth) ?? 3
        fit = try c.decodeLossyValue(of: GarmentFit.self, forKey: .fit)
        vibes = try c.decodeLossyArray(of: Vibe.self, forKey: .vibes)
        fabric = try c.decodeIfPresent(String.self, forKey: .fabric) ?? ""
        brand = try c.decodeIfPresent(String.self, forKey: .brand)
        topEdge = try c.decodeLossyValue(of: PhotoEdge.self, forKey: .topEdge)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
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
        try c.encodeIfPresent(topEdge, forKey: .topEdge)
    }
}

/// Request body for `tag-item`.
public struct TagItemRequest: Encodable, Sendable {
    public struct Image: Encodable, Sendable {
        public let mimeType: String
        public let data: String

        enum CodingKeys: String, CodingKey {
            case mimeType = "mime_type"
            case data
        }
    }

    public let image: Image

    /// - Parameter jpeg: The cutout flattened onto white, already downscaled.
    public init(jpeg: Data) {
        image = Image(mimeType: "image/jpeg", data: jpeg.base64EncodedString())
    }
}

/// Successful response from `tag-item`.
public struct TagItemResponse: Decodable, Sendable {
    public let tags: ItemTags
    public let model: String
    public let attempts: Int
    public let latencyMs: Int

    public init(tags: ItemTags, model: String, attempts: Int, latencyMs: Int) {
        self.tags = tags
        self.model = model
        self.attempts = attempts
        self.latencyMs = latencyMs
    }

    enum CodingKeys: String, CodingKey {
        case tags, model, attempts
        case latencyMs = "latency_ms"
    }
}

/// Error body every Edge Function returns on failure.
public struct EdgeFunctionError: Decodable, Sendable, Error {
    public struct Detail: Decodable, Sendable {
        public let code: String
        public let message: String
    }

    public let error: Detail
    public let requestID: String?

    enum CodingKeys: String, CodingKey {
        case error
        case requestID = "request_id"
    }
}
