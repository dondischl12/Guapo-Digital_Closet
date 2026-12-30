import Foundation

/// Editable form state for a garment: what the tag sheet in "Add a piece" and
/// the item detail screen bind their controls to.
///
/// Strings are non-optional here (text fields want `String`), and become nil
/// in the `Item` when left blank.
public struct ItemDraft: Hashable, Sendable {
    public var name: String
    public var category: GarmentCategory
    public var subcategory: String
    public var colors: [GarmentColor]
    public var pattern: GarmentPattern?
    public var formality: Int?
    public var seasons: Set<Season>
    public var warmth: Int?
    public var fit: GarmentFit?
    public var vibes: [Vibe]
    public var fabric: String
    public var brand: String
    public var fitNotes: String
    public var status: ItemStatus
    public var singleShoe: Bool

    public static let maxColors = 3
    public static let maxVibes = 3
    public static let maxNameLength = 60

    public init(
        name: String = "",
        category: GarmentCategory = .top,
        subcategory: String = "",
        colors: [GarmentColor] = [],
        pattern: GarmentPattern? = nil,
        formality: Int? = nil,
        seasons: Set<Season> = [],
        warmth: Int? = nil,
        fit: GarmentFit? = nil,
        vibes: [Vibe] = [],
        fabric: String = "",
        brand: String = "",
        fitNotes: String = "",
        status: ItemStatus = .available,
        singleShoe: Bool = false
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
        self.fitNotes = fitNotes
        self.status = status
        self.singleShoe = singleShoe
    }

    /// Prefill from the tagger. `singleShoe` comes from on-device Vision, not the LLM.
    public init(tags: ItemTags, singleShoe: Bool = false) {
        self.init(
            name: tags.name,
            category: tags.category,
            subcategory: tags.subcategory,
            colors: Array(tags.colors.prefix(Self.maxColors)),
            pattern: tags.pattern,
            formality: tags.formality,
            seasons: Set(tags.seasons),
            warmth: tags.warmth,
            fit: tags.fit,
            vibes: Array(tags.vibes.prefix(Self.maxVibes)),
            fabric: tags.fabric,
            brand: tags.brand ?? "",
            singleShoe: tags.category == .shoes && singleShoe
        )
    }

    public init(item: Item) {
        self.init(
            name: item.name,
            category: item.category,
            subcategory: item.subcategory ?? "",
            colors: item.colors,
            pattern: item.pattern,
            formality: item.formality,
            seasons: Set(item.seasons),
            warmth: item.warmth,
            fit: item.fit,
            vibes: item.vibes,
            fabric: item.fabric ?? "",
            brand: item.brand ?? "",
            fitNotes: item.fitNotes ?? "",
            status: item.status,
            singleShoe: item.singleShoe
        )
    }

    // MARK: Validation

    public enum Issue: Hashable, Sendable {
        case nameMissing
        case nameTooLong
        case colorMissing
        case tooManyColors
        case tooManyVibes

        public var message: String {
            switch self {
            case .nameMissing: "Give this piece a name."
            case .nameTooLong: "Keep the name under \(ItemDraft.maxNameLength) characters."
            case .colorMissing: "Pick at least one color."
            case .tooManyColors: "Pick up to \(ItemDraft.maxColors) colors."
            case .tooManyVibes: "Pick up to \(ItemDraft.maxVibes) vibes."
            }
        }
    }

    /// What stops the draft from saving, in display order. The name is
    /// measured in code points, the unit of the `items.name` CHECK
    /// (`char_length`): "👍🏽" is one character but two code points.
    public var issues: [Issue] {
        var issues: [Issue] = []
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmedName.isEmpty { issues.append(.nameMissing) }
        if trimmedName.unicodeScalars.count > Self.maxNameLength { issues.append(.nameTooLong) }
        if colors.isEmpty { issues.append(.colorMissing) }
        if colors.count > Self.maxColors { issues.append(.tooManyColors) }
        if vibes.count > Self.maxVibes { issues.append(.tooManyVibes) }
        return issues
    }

    public var isValid: Bool { issues.isEmpty }

    // MARK: Toggling helpers (keep order: first picked = dominant)

    public mutating func toggle(_ color: GarmentColor) {
        if let index = colors.firstIndex(of: color) {
            colors.remove(at: index)
        } else if colors.count < Self.maxColors {
            colors.append(color)
        }
    }

    public mutating func toggle(_ vibe: Vibe) {
        if let index = vibes.firstIndex(of: vibe) {
            vibes.remove(at: index)
        } else if vibes.count < Self.maxVibes {
            vibes.append(vibe)
        }
    }

    public mutating func toggle(_ season: Season) {
        if seasons.contains(season) {
            seasons.remove(season)
        } else {
            seasons.insert(season)
        }
    }

    // MARK: Output

    /// A new item stored under the owner's folder.
    public func makeItem(id: UUID, owner: UUID, createdAt: Date = .now) -> Item {
        applied(to: Item(
            id: id,
            createdAt: createdAt,
            imagePath: StoragePath.original(owner: owner, item: id),
            cutoutPath: StoragePath.cutout(owner: owner, item: id),
            name: "",
            category: category,
            colors: []
        ))
    }

    /// `item` with this draft's descriptive fields; identity and photos are kept.
    public func applied(to item: Item) -> Item {
        var result = item
        result.name = name.trimmed
        result.category = UpperKind.infer(category, type: subcategory, name: name)?.slot.category ?? category
        result.subcategory = subcategory.trimmed.lowercased().nilIfEmpty
        result.colors = Array(colors.prefix(Self.maxColors))
        result.pattern = pattern
        result.formality = formality.map { min(max($0, Formality.range.lowerBound), Formality.range.upperBound) }
        result.seasons = Season.allCases.filter(seasons.contains)
        result.warmth = warmth.map { min(max($0, Warmth.range.lowerBound), Warmth.range.upperBound) }
        result.fit = fit
        result.vibes = Array(vibes.prefix(Self.maxVibes))
        result.fabric = fabric.trimmed.nilIfEmpty
        result.brand = brand.trimmed.nilIfEmpty
        result.fitNotes = fitNotes.trimmed.nilIfEmpty
        result.status = status
        result.singleShoe = category == .shoes && singleShoe
        return result
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var nilIfEmpty: String? { isEmpty ? nil : self }
}
