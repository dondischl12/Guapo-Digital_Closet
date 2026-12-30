import Foundation

/// Dressing roles are derived at read time so old photos benefit without a migration.
public enum UpperKind: String, CaseIterable, Identifiable, Sendable {
    case base, tee, shirt, knit, hood, over, jacket, coat
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .base: "Underlayers"
        case .tee: "Tees & polos"
        case .shirt: "Shirts"
        case .knit: "Knits"
        case .hood: "Hoodies & sweats"
        case .over: "Overshirts"
        case .jacket: "Jackets"
        case .coat: "Coats"
        }
    }

    public var types: [String] {
        switch self {
        case .base: ["long-sleeve undershirt", "thermal base layer", "undershirt"]
        case .tee: ["t-shirt", "long-sleeve tee", "polo", "jersey", "tank", "henley"]
        case .shirt: ["shirt", "oxford shirt", "linen shirt", "blouse", "button-down"]
        case .knit: ["sweater", "knit", "crewneck", "quarter-zip", "turtleneck", "cardigan"]
        case .hood: ["hoodie", "zip-up hoodie", "sweatshirt", "fleece pullover"]
        case .over: ["overshirt", "shacket"]
        case .jacket: ["jacket", "suede jacket", "leather jacket", "denim jacket", "bomber", "blazer", "vest", "windbreaker", "rain shell"]
        case .coat: ["coat", "overcoat", "trench coat", "parka", "puffer"]
        }
    }

    public var defaultWarmth: Int {
        switch self {
        case .base: 2
        case .tee: 2
        case .shirt: 2
        case .knit: 3
        case .hood: 3
        case .over: 3
        case .jacket: 3
        case .coat: 4
        }
    }

    public var slot: OutfitSlot {
        switch self {
        case .base: .top
        case .tee: .top
        case .shirt: .top
        case .knit: .layer
        case .hood: .layer
        case .over: .layer
        case .jacket: .outerwear
        case .coat: .outerwear
        }
    }

    public var use: String {
        switch self {
        case .base: "Under a shirt, knit or hoodie"
        case .tee: "On its own or under a layer"
        case .shirt: "On its own, over an undershirt or under a knit"
        case .knit, .hood, .over: "On its own or over a lighter top"
        case .jacket, .coat: "Outside a shirt or mid-layer"
        }
    }

    public static func infer(_ category: GarmentCategory, type: String?, name: String) -> Self? {
        guard category == .top || category == .outerwear else { return nil }
        let kind = type?.trimmed.lowercased() ?? ""
        let label = ["", "top", "outerwear", "layer"].contains(kind) ? name.lowercased() : kind
        if let exact = allCases.first(where: { $0.types.contains(label) }) { return exact }
        return classify(label) ?? (category == .outerwear ? .jacket : .tee)
    }

    private static func classify(_ label: String) -> Self? {
        func has(_ words: String...) -> Bool { words.contains { label.contains($0) } }
        if has("undershirt", "base layer", "baselayer", "thermal underwear") { return .base }
        if has("overshirt", "over-shirt", "shacket", "shirt jacket") { return .over }
        if has("coat", "parka", "puffer") { return .coat }
        if has("jacket", "bomber", "blazer", "shell", "windbreaker", "vest", "anorak") { return .jacket }
        if has("tee", "t-shirt", "t shirt", "tank", "jersey", "polo", "henley") { return .tee }
        if has("hoodie", "hooded sweatshirt", "sweatshirt", "hoody", "fleece pullover") { return .hood }
        if has(
            "sweater",
            "crewneck",
            "crew neck",
            "quarter-zip",
            "quarter zip",
            "half-zip",
            "half zip",
            "1/4 zip",
            "cardigan",
            "jumper",
            "pullover",
            "zip-up",
            "zip up",
            "knit",
            "turtleneck"
        ) { return .knit }
        if has("shirt", "button-down", "button down", "oxford", "blouse") { return .shirt }

        return nil
    }
}

public enum Layering {
    public static func kind(_ item: Item) -> UpperKind? {
        UpperKind.infer(item.category, type: item.subcategory, name: item.name)
    }

    public static func role(of item: Item) -> OutfitSlot {
        if kind(item) == .knit, item.subcategory?.lowercased() == "turtleneck" { return .top }
        return kind(item)?.slot ?? item.category.slot
    }

    public static func isMidLayer(_ item: Item) -> Bool {
        role(of: item) == .layer
    }

    public static func hasBaseTop(_ items: some Sequence<Item>) -> Bool {
        items.contains { role(of: $0) == .top }
    }

    public static func slot(of item: Item, hasBaseTop: Bool) -> OutfitSlot {
        isMidLayer(item) && !hasBaseTop ? .top : role(of: item)
    }

    /// Flexible pieces can move to the main top. A dedicated underlayer needs a visible top.
    public static func compatible(top: Item?, layer: Item?) -> Bool {
        guard let top else { return true }
        if kind(top) == .base { return layer != nil }
        if let layer { return !isMidLayer(top) && kind(layer) != .shirt }
        return true
    }

    /// Each piece's slot when looks are built from `items`.
    public static func slots(for items: [Item]) -> [UUID: OutfitSlot] {
        let hasBase = hasBaseTop(items)
        return Dictionary(items.map { ($0.id, slot(of: $0, hasBaseTop: hasBase)) }, uniquingKeysWith: { first, _ in first })
    }
}
