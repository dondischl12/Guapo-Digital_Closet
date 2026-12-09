import Foundation

/// Which tops are worn over another top.
///
/// A sweater, quarter-zip, cardigan, hoodie, sweatshirt or overshirt is a mid
/// layer: a look wears it over a base top (a tee, shirt, polo…) in the
/// `.layer` slot, the way people actually dress. A closet with no base top to
/// wear underneath lets its mid layers stand in as the top, so it can still
/// make a look.
public enum Layering {
    /// Subcategory words for tops worn over a base top.
    static let midLayerWords = [
        "sweater", "crewneck", "crew neck", "quarter-zip", "quarter zip", "half-zip", "half zip", "1/4 zip",
        "cardigan", "hoodie", "sweatshirt", "overshirt", "shacket", "jumper", "pullover", "zip-up", "zip up",
    ]

    /// Words that keep a top a base top whatever else it says ("crewneck tee").
    static let baseTopWords = ["tee", "t-shirt", "tank"]

    public static func isMidLayer(_ item: Item) -> Bool {
        guard item.category == .top, let subcategory = item.subcategory?.lowercased() else { return false }
        if baseTopWords.contains(where: { subcategory.contains($0) }) { return false }
        return midLayerWords.contains { subcategory.contains($0) }
    }

    /// Whether any of these pieces is a top that can go under a mid layer.
    public static func hasBaseTop(_ items: some Sequence<Item>) -> Bool {
        items.contains { $0.category == .top && !isMidLayer($0) }
    }

    /// The slot a piece takes: a mid layer goes over the top when there is a
    /// base top to wear under it, and stands in as the top when there isn't.
    public static func slot(of item: Item, hasBaseTop: Bool) -> OutfitSlot {
        isMidLayer(item) && hasBaseTop ? .layer : item.category.slot
    }

    /// Each piece's slot when looks are built from `items`.
    public static func slots(for items: [Item]) -> [UUID: OutfitSlot] {
        let hasBase = hasBaseTop(items)
        return Dictionary(items.map { ($0.id, slot(of: $0, hasBaseTop: hasBase)) }, uniquingKeysWith: { first, _ in first })
    }
}
