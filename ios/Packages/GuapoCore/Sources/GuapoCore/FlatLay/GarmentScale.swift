import Foundation

/// How big a piece is in real life, so a look can lay pieces out in proportion:
/// jeans longer than a sweater, loafers a third of a coat.
///
/// The size is in centimetres: the length (collar or waistband to hem) for
/// clothes, the longest side for shoes and accessories. It comes from the
/// subcategory's words, first match wins, so "sweatshirt" is checked before
/// "shirt"; anything unknown gets its category's usual size.
public enum GarmentScale {
    /// What the size measures on the cutout.
    public enum Axis: Sendable {
        case height
        case longestSide
    }

    public static func axis(of category: GarmentCategory) -> Axis {
        switch category {
        case .top, .bottom, .outerwear, .fullBody: .height
        case .shoes, .accessory: .longestSide
        }
    }

    public static func size(of category: GarmentCategory, subcategory: String?) -> Double {
        let words = subcategory?.lowercased() ?? ""
        let table = sizes[category] ?? []
        return table.first { !$0.word.isEmpty && words.contains($0.word) }?.centimetres ?? usual[category] ?? 70
    }

    /// Whether an accessory's subcategory names a bag.
    public static func isBag(_ subcategory: String?) -> Bool {
        let words = subcategory?.lowercased() ?? ""
        return ["bag", "tote", "backpack", "purse", "clutch"].contains { words.contains($0) }
    }

    static let usual: [GarmentCategory: Double] = [
        .top: 70, .bottom: 102, .outerwear: 76, .fullBody: 120, .shoes: 30, .accessory: 28,
    ]

    /// Ordered lists: the first word found in the subcategory wins.
    static let sizes: [GarmentCategory: [(word: String, centimetres: Double)]] = [
        .top: [
            ("t-shirt", 70), ("tee", 70), ("tank", 66), ("sweatshirt", 68), ("overshirt", 76), ("hoodie", 70),
            ("quarter", 68), ("half-zip", 68), ("cardigan", 66), ("sweater", 66), ("crewneck", 66),
            ("turtleneck", 66), ("polo", 70), ("henley", 70), ("blouse", 64), ("oxford", 78), ("shirt", 77),
        ],
        .bottom: [
            ("shorts", 50), ("mini", 42), ("midi", 78), ("maxi", 100), ("skirt", 62), ("legging", 92),
            ("jogger", 98), ("sweatpant", 98), ("jeans", 104), ("chino", 102), ("cargo", 102), ("trouser", 104),
        ],
        .outerwear: [
            ("trench", 110), ("overcoat", 105), ("parka", 88), ("puffer", 72), ("bomber", 64), ("denim", 62),
            ("leather", 62), ("chore", 72), ("blazer", 76), ("fleece", 68), ("rain", 78), ("vest", 62),
            ("coat", 95), ("jacket", 70),
        ],
        .fullBody: [
            ("mini", 85), ("maxi", 140), ("midi", 120), ("dress", 110), ("jumpsuit", 145), ("overall", 140),
            ("suit", 150),
        ],
        .shoes: [("sandal", 27), ("slide", 27), ("boot", 31)],
        .accessory: [
            ("beanie", 24), ("cap", 26), ("hat", 34), ("scarf", 75), ("belt", 55), ("backpack", 45), ("tote", 45),
            ("bag", 38), ("sunglasses", 15), ("watch", 22), ("ring", 6), ("bracelet", 9), ("necklace", 16),
            ("jewel", 14), ("glove", 26),
        ],
    ]
}
