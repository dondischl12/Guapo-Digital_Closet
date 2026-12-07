import Foundation

// The closet vocabulary. Raw values are the wire and database ids defined in
// supabase/functions/_shared/taxonomy.json; TaxonomyContractTests fails if
// these enums drift from that file.
//
// Swift note: an enum with `String` raw values is how Swift models a closed
// set of string constants (like a Python `StrEnum`). `CaseIterable` gives you
// `.allCases`, and `Codable` makes it encode/decode as its raw string.

public enum GarmentCategory: String, CaseIterable, Codable, Sendable, Identifiable {
    case top
    case bottom
    case outerwear
    case shoes
    case accessory
    case fullBody = "full_body"

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .top: "Top"
        case .bottom: "Bottom"
        case .outerwear: "Outerwear"
        case .shoes: "Shoes"
        case .accessory: "Accessory"
        case .fullBody: "Full look"
        }
    }

    /// Plural form used by tabs and filters ("Tops", "Bottoms").
    public var pluralLabel: String {
        switch self {
        case .top: "Tops"
        case .bottom: "Bottoms"
        case .outerwear: "Outerwear"
        case .shoes: "Shoes"
        case .accessory: "Accessories"
        case .fullBody: "Full looks"
        }
    }

    /// Mirrors taxonomy.json; the tag form offers these as quick picks.
    public var suggestedSubcategories: [String] {
        switch self {
        case .top:
            [
                "t-shirt",
                "long-sleeve tee",
                "polo",
                "shirt",
                "oxford shirt",
                "overshirt",
                "henley",
                "tank",
                "sweater",
                "crewneck",
                "quarter-zip",
                "cardigan",
                "turtleneck",
                "hoodie",
                "sweatshirt",
                "blouse",
            ]
        case .bottom:
            ["jeans", "chinos", "trousers", "wide-leg trousers", "cargos", "joggers", "sweatpants", "shorts", "skirt"]
        case .outerwear:
            [
                "coat",
                "overcoat",
                "trench coat",
                "puffer",
                "parka",
                "bomber",
                "denim jacket",
                "leather jacket",
                "chore jacket",
                "blazer",
                "fleece",
                "rain jacket",
                "vest",
            ]
        case .shoes:
            ["sneakers", "running shoes", "loafers", "boots", "chelsea boots", "derbies", "oxfords", "sandals", "slides"]
        case .accessory:
            ["cap", "beanie", "scarf", "belt", "bag", "sunglasses", "watch", "jewelry", "gloves"]
        case .fullBody:
            ["dress", "jumpsuit", "overalls", "suit"]
        }
    }

    /// The flat-lay / outfit slot this category occupies.
    public var slot: OutfitSlot {
        switch self {
        case .top: .top
        case .bottom: .bottom
        case .outerwear: .outerwear
        case .shoes: .shoes
        case .accessory: .accessory
        case .fullBody: .fullBody
        }
    }
}

public enum GarmentPattern: String, CaseIterable, Codable, Sendable, Identifiable {
    case solid, stripe, plaid, graphic, floral, print, camo, colorblock, textured

    public var id: String { rawValue }
    public var label: String { rawValue.capitalized }
}

public enum GarmentFit: String, CaseIterable, Codable, Sendable, Identifiable {
    case slim, regular, relaxed, oversized, cropped

    public var id: String { rawValue }
    public var label: String { rawValue.capitalized }
}

public enum Season: String, CaseIterable, Codable, Sendable, Identifiable {
    case spring, summer, fall, winter

    public var id: String { rawValue }
    public var label: String { rawValue.capitalized }

    /// Northern-hemisphere meteorological season for a day (Dec–Feb is winter).
    public static func current(for day: CalendarDay) -> Season {
        switch day.month {
        case 3...5: .spring
        case 6...8: .summer
        case 9...11: .fall
        default: .winter
        }
    }
}

public enum ItemStatus: String, CaseIterable, Codable, Sendable, Identifiable {
    case available
    case laundry
    case stored

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .available: "Available"
        case .laundry: "In the wash"
        case .stored: "Stored"
        }
    }
}

public enum Vibe: String, CaseIterable, Codable, Sendable, Identifiable {
    case minimal
    case classic
    case prep
    case oldMoney = "old_money"
    case tailored
    case smartCasual = "smart_casual"
    case streetwear
    case workwear
    case athleisure
    case outdoor
    case vintage
    case edgy
    case grunge
    case bohemian
    case y2k

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .oldMoney: "Old money"
        case .smartCasual: "Smart casual"
        case .y2k: "Y2K"
        default: rawValue.capitalized
        }
    }
}

/// Formality 1–5 as the tagger defines it.
public enum Formality {
    public static let range = 1...5

    public static func label(_ value: Int) -> String {
        switch value {
        case 1: "Athletic, lounge"
        case 2: "Casual"
        case 3: "Smart casual"
        case 4: "Dressy"
        case 5: "Formal"
        default: "—"
        }
    }
}

/// Warmth 1–5 as the tagger defines it.
public enum Warmth {
    public static let range = 1...5

    public static func label(_ value: Int) -> String {
        switch value {
        case 1: "Hot weather"
        case 2: "Light"
        case 3: "Mid-weight"
        case 4: "Warm"
        case 5: "Heavy winter"
        default: "—"
        }
    }
}
